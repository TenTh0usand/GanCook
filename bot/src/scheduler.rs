#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BatchTimingConfig {
    /// Minimum seconds elapsed since the first message (`started_at`). Default: 900s (15 min).
    pub batch_window_secs: i64,
    /// Minimum quiet seconds elapsed since the latest message (`last_msg_at`). Default: 600s (10 min).
    pub quiet_grace_secs: i64,
    /// Absolute safety cap since `started_at` if messages keep arriving continuously. Default: 7200s (2 h).
    pub max_wait_secs: i64,
    /// Maximum images per batch before flushing immediately to keep vision context crisp. Default: 12.
    pub max_batch_images: usize,
}

impl Default for BatchTimingConfig {
    fn default() -> Self {
        Self {
            batch_window_secs: 900,
            quiet_grace_secs: 600,
            max_wait_secs: 7200,
            max_batch_images: 12,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FlushReason {
    /// Batch reached `max_batch_images`.
    MaxImages,
    /// `now - started_at >= batch_window_secs` AND `now - last_msg_at >= quiet_grace_secs`.
    WindowAndQuiet,
    /// `now - started_at >= max_wait_secs` (safety cap for continuous messaging).
    MaxWaitCap,
    /// User manually triggered `/now`.
    ManualNow,
}

impl FlushReason {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::MaxImages => "max_images",
            Self::WindowAndQuiet => "window_and_quiet",
            Self::MaxWaitCap => "max_wait_cap",
            Self::ManualNow => "manual_now",
        }
    }
}

/// Pure anti-tear batch flush predicate.
///
/// Returns `Some(FlushReason)` iff at least one condition holds:
/// 1. `max_batch_images > 0 && image_count >= max_batch_images`, OR
/// 2. `now - started_at >= batch_window_secs && now - last_msg_at >= quiet_grace_secs`, OR
/// 3. `max_wait_secs > 0 && now - started_at >= max_wait_secs`.
pub fn flush_reason(
    started_at: i64,
    last_msg_at: i64,
    image_count: usize,
    now: i64,
    cfg: &BatchTimingConfig,
) -> Option<FlushReason> {
    if cfg.max_batch_images > 0 && image_count >= cfg.max_batch_images {
        return Some(FlushReason::MaxImages);
    }

    let elapsed_since_first = now.saturating_sub(started_at);
    let quiet_since_last = now.saturating_sub(last_msg_at);

    if elapsed_since_first >= cfg.batch_window_secs && quiet_since_last >= cfg.quiet_grace_secs {
        return Some(FlushReason::WindowAndQuiet);
    }

    if cfg.max_wait_secs > 0 && elapsed_since_first >= cfg.max_wait_secs {
        return Some(FlushReason::MaxWaitCap);
    }

    None
}

/// Convenience boolean wrapper around [`flush_reason`].
pub fn should_flush(
    started_at: i64,
    last_msg_at: i64,
    image_count: usize,
    now: i64,
    cfg: &BatchTimingConfig,
) -> bool {
    flush_reason(started_at, last_msg_at, image_count, now, cfg).is_some()
}

/// Computes remaining seconds until the batch is eligible for automatic flush.
/// Returns `0` if already ready to flush.
pub fn seconds_until_flush(
    started_at: i64,
    last_msg_at: i64,
    image_count: usize,
    now: i64,
    cfg: &BatchTimingConfig,
) -> i64 {
    if should_flush(started_at, last_msg_at, image_count, now, cfg) {
        return 0;
    }

    let by_window = started_at.saturating_add(cfg.batch_window_secs);
    let by_quiet = last_msg_at.saturating_add(cfg.quiet_grace_secs);
    let mut target = by_window.max(by_quiet);

    if cfg.max_wait_secs > 0 {
        let by_cap = started_at.saturating_add(cfg.max_wait_secs);
        target = target.min(by_cap);
    }

    target.saturating_sub(now).max(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hms(h: i64, m: i64, s: i64) -> i64 {
        // Synthetic unix timestamp offset for readable clock-time tests
        1_700_000_000 + h * 3600 + m * 60 + s
    }

    #[test]
    fn single_message_waits_full_15m_window_with_10m_quiet_satisfied() {
        let cfg = BatchTimingConfig::default(); // 900s window, 600s quiet, 7200s cap, 12 imgs
        let t0 = hms(17, 0, 0);

        // 10m later: quiet >= 600s, but window only 600s < 900s -> must NOT flush
        assert!(!should_flush(t0, t0, 1, hms(17, 10, 0), &cfg));
        assert_eq!(seconds_until_flush(t0, t0, 1, hms(17, 10, 0), &cfg), 300);

        // 14m59s later -> still must NOT flush
        assert!(!should_flush(t0, t0, 1, hms(17, 14, 59), &cfg));
        assert_eq!(seconds_until_flush(t0, t0, 1, hms(17, 14, 59), &cfg), 1);

        // Exact 15m00s later -> elapsed=900 >= 900 AND quiet=900 >= 600 -> FLUSH
        assert_eq!(
            flush_reason(t0, t0, 1, hms(17, 15, 0), &cfg),
            Some(FlushReason::WindowAndQuiet)
        );
        assert_eq!(seconds_until_flush(t0, t0, 1, hms(17, 15, 0), &cfg), 0);
    }

    #[test]
    fn anti_tear_15m_window_and_10m_quiet_grace_prevents_split() {
        let cfg = BatchTimingConfig::default(); // 900s window + 600s quiet
        let msg1 = hms(17, 15, 0);
        let msg2 = hms(17, 29, 45);
        let msg3 = hms(17, 30, 12);

        // At 17:30:00 (15m after msg1), msg2 was only 15s ago -> MUST NOT tear!
        assert!(!should_flush(msg1, msg2, 2, hms(17, 30, 0), &cfg));
        assert_eq!(
            seconds_until_flush(msg1, msg2, 2, hms(17, 30, 0), &cfg),
            585
        );

        // msg3 arrives at 17:30:12, resetting quiet timer
        assert!(!should_flush(msg1, msg3, 3, hms(17, 35, 0), &cfg));
        assert!(!should_flush(msg1, msg3, 3, hms(17, 40, 11), &cfg));
        assert_eq!(seconds_until_flush(msg1, msg3, 3, hms(17, 40, 11), &cfg), 1);

        // Exact 10m after msg3 (17:40:12): elapsed=1512 >= 900 AND quiet=600 >= 600 -> FLUSH!
        assert_eq!(
            flush_reason(msg1, msg3, 3, hms(17, 40, 12), &cfg),
            Some(FlushReason::WindowAndQuiet)
        );
    }

    #[test]
    fn anti_tear_edge_case_172945_and_173012_with_30m_2m_config() {
        let cfg = BatchTimingConfig {
            batch_window_secs: 1800,
            quiet_grace_secs: 120,
            max_wait_secs: 7200,
            max_batch_images: 12,
        };
        let first = hms(17, 0, 0);
        let msg_before_cut = hms(17, 29, 45);
        let msg_after_cut = hms(17, 30, 12);

        // At 17:30:00, quiet is only 15s (< 120s) -> extends smoothly
        assert!(!should_flush(
            first,
            msg_before_cut,
            2,
            hms(17, 30, 0),
            &cfg
        ));
        // Msg at 17:30:12 lands in the SAME batch!
        assert!(!should_flush(
            first,
            msg_after_cut,
            3,
            hms(17, 32, 11),
            &cfg
        ));
        // Quiet reaches 120s at 17:32:12 -> flushes together!
        assert_eq!(
            flush_reason(first, msg_after_cut, 3, hms(17, 32, 12), &cfg),
            Some(FlushReason::WindowAndQuiet)
        );
    }

    #[test]
    fn max_batch_images_flushes_immediately() {
        let cfg = BatchTimingConfig::default();
        let t0 = hms(18, 0, 0);
        assert!(!should_flush(t0, t0, 11, hms(18, 0, 30), &cfg));
        assert_eq!(
            flush_reason(t0, t0, 12, hms(18, 0, 30), &cfg),
            Some(FlushReason::MaxImages)
        );
        assert_eq!(seconds_until_flush(t0, t0, 12, hms(18, 0, 30), &cfg), 0);
    }

    #[test]
    fn max_wait_safety_cap_breaks_continuous_stream() {
        let cfg = BatchTimingConfig::default(); // 7200s cap
        let t0 = hms(17, 0, 0);
        let recent_msg = hms(18, 59, 30); // only 30s quiet

        // 1s before cap: quiet is 29s (< 600s), elapsed is 7199s (< 7200s) -> wait
        assert!(!should_flush(t0, recent_msg, 4, hms(18, 59, 59), &cfg));
        assert_eq!(
            seconds_until_flush(t0, recent_msg, 4, hms(18, 59, 59), &cfg),
            1
        );

        // At 2h cap (19:00:00): flushes via MaxWaitCap even though quiet is only 30s
        assert_eq!(
            flush_reason(t0, recent_msg, 4, hms(19, 0, 0), &cfg),
            Some(FlushReason::MaxWaitCap)
        );
    }
}
