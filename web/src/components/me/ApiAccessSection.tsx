import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m, useReducedMotion } from 'motion/react';
import {
  CheckIcon,
  ChevronRightIcon,
  ClipboardListIcon,
  CopyIcon,
  KeyIcon,
  PlusIcon,
  RefreshCwIcon,
  ShieldIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
  useIconHover,
} from '@/components/icons';
import {
  Badge,
  Button,
  Card,
  CopyButton,
  DialogSheet,
  FieldLabel,
  Input,
  Segmented,
  Skeleton,
  isEnterSubmit,
  useToast,
} from '@/components/ui';
import type { BadgeTone } from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { ApiError, api } from '@/lib/api';
import { cn, type TranslateFn } from '@/lib/format';
import { DURATIONS, EASINGS, SPRINGS } from '@/lib/motion';
import type {
  AgentAuditLogItem,
  ScopedApiTokenItem,
  TokenPreset,
} from '@/lib/types';

export const ALL_TOKEN_SCOPES = [
  'read:all',
  'write:prep',
  'write:photos',
  'write:orders',
  'write:duties',
  'write:outing',
  'write:reviews',
  'write:dishes:create',
  'write:dishes:edit',
  'write:meals:create',
  'write:meals:manage',
  'delete:own_recent',
] as const;

export type BuiltinTokenPreset = Exclude<TokenPreset, 'custom'>;

export const TOKEN_PRESET_SCOPES: Record<BuiltinTokenPreset, readonly string[]> = {
  readonly: ['read:all'],
  recorder: [
    'read:all',
    'write:prep',
    'write:photos',
    'write:orders',
    'write:duties',
    'write:outing',
    'write:reviews',
    'write:dishes:create',
    'write:meals:create',
    'delete:own_recent',
  ],
  manager: [
    'read:all',
    'write:prep',
    'write:photos',
    'write:orders',
    'write:duties',
    'write:outing',
    'write:reviews',
    'write:dishes:create',
    'write:dishes:edit',
    'write:meals:create',
    'write:meals:manage',
    'delete:own_recent',
  ],
};

const PRESET_ORDER: readonly BuiltinTokenPreset[] = [
  'readonly',
  'recorder',
  'manager',
];

type ExpiryOption = '30' | '90' | '365' | 'never';
type ConnectTab = 'prompt' | 'mcp' | 'cli' | 'telegram';

export function normalizeTokenPreset(raw?: string | null): TokenPreset {
  if (raw === 'readonly' || raw === 'recorder' || raw === 'manager' || raw === 'custom') {
    return raw;
  }
  return 'custom';
}

export function presetBadgeTone(preset: TokenPreset): BadgeTone {
  switch (preset) {
    case 'readonly':
      return 'info';
    case 'recorder':
      return 'brand';
    case 'manager':
      return 'order';
    default:
      return 'neutral';
  }
}

export function formatShortDate(unixSec: number, timezone?: string): string {
  const sec = unixSec > 1e12 ? Math.floor(unixSec / 1000) : unixSec;
  try {
    return new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(new Date(sec * 1000));
  } catch {
    return new Date(sec * 1000).toISOString().slice(0, 10);
  }
}

export function formatRelativeTime(
  unixSec: number,
  t: TranslateFn,
  timezone?: string,
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const sec = unixSec > 1e12 ? Math.floor(unixSec / 1000) : unixSec;
  const diff = Math.max(0, nowSec - sec);
  if (diff < 60) return t('agent.rel.justNow');
  if (diff < 3600) return t('agent.rel.minsAgo', { n: Math.floor(diff / 60) });
  if (diff < 86400) return t('agent.rel.hoursAgo', { n: Math.floor(diff / 3600) });
  const days = Math.floor(diff / 86400);
  if (days <= 30) return t('agent.rel.daysAgo', { n: days });
  return formatShortDate(sec, timezone);
}

export function getExpiryBadgeInfo(
  expiresAt: number | null | undefined,
  t: TranslateFn,
  timezone?: string,
  nowSec = Math.floor(Date.now() / 1000),
): { tone: BadgeTone; label: string } {
  if (expiresAt == null) {
    return { tone: 'neutral', label: t('agent.neverExpires') };
  }
  const sec = expiresAt > 1e12 ? Math.floor(expiresAt / 1000) : expiresAt;
  if (sec <= nowSec) {
    return { tone: 'danger', label: t('agent.expired') };
  }
  const daysLeft = Math.max(1, Math.ceil((sec - nowSec) / 86400));
  if (daysLeft <= 7) {
    return { tone: 'prep', label: t('agent.expiresInDays', { n: daysLeft }) };
  }
  return {
    tone: 'neutral',
    label: t('agent.expiresOn', { d: formatShortDate(sec, timezone) }),
  };
}

function inferPresetFromScopes(scopes: readonly string[]): TokenPreset {
  const set = new Set(scopes);
  for (const key of PRESET_ORDER) {
    const expected = TOKEN_PRESET_SCOPES[key];
    if (expected.length === set.size && expected.every((s) => set.has(s))) {
      return key;
    }
  }
  return 'custom';
}

function auditStatusTone(status: string): BadgeTone {
  const normalized = status.toLowerCase();
  if (normalized === 'ok' || normalized === 'success') return 'success';
  if (normalized === 'denied' || normalized === 'forbidden') return 'prep';
  return 'danger';
}

function auditStatusLabelKey(status: string): string {
  const normalized = status.toLowerCase();
  if (normalized === 'ok' || normalized === 'success') return 'agent.status.ok';
  if (normalized === 'denied' || normalized === 'forbidden') return 'agent.status.denied';
  return 'agent.status.error';
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to execCommand fallback for plain HTTP LAN
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function hasActiveTextSelection(): boolean {
  if (typeof window === 'undefined') return false;
  const sel = window.getSelection();
  return Boolean(sel && sel.toString().length > 0);
}

export function ApiAccessSection() {
  const { timezone, user, familyName } = useApp();
  const { locale, t } = useI18n();
  const toast = useToast();
  const reduceMotion = useReducedMotion();
  const createBtnHover = useIconHover<HTMLButtonElement>();

  const [tokens, setTokens] = useState<ScopedApiTokenItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AgentAuditLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Create Token DialogSheet state
  const [createOpen, setCreateOpen] = useState(false);
  const [tokenName, setTokenName] = useState('');
  const [preset, setPreset] = useState<TokenPreset>('recorder');
  const [selectedScopes, setSelectedScopes] = useState<string[]>([
    ...TOKEN_PRESET_SCOPES.recorder,
  ]);
  const [customExpanded, setCustomExpanded] = useState(false);
  const [expiry, setExpiry] = useState<ExpiryOption>('90');
  const [creating, setCreating] = useState(false);

  // One-Time Plaintext Reveal Banner + Quick Connect Tabs
  const [freshToken, setFreshToken] = useState<{
    token: string;
    item: ScopedApiTokenItem;
  } | null>(null);
  const [connectTab, setConnectTab] = useState<ConnectTab>('prompt');
  // Click-to-copy shimmer micro-craft state for token & code snippet containers
  const [tokenBoxCopied, setTokenBoxCopied] = useState(false);
  const [tokenBoxSeq, setTokenBoxSeq] = useState(0);
  const tokenBoxTimerRef = useRef<number | null>(null);

  const [snippetCopied, setSnippetCopied] = useState(false);
  const [snippetSeq, setSnippetSeq] = useState(0);
  const snippetTimerRef = useRef<number | null>(null);

  // Optional client-only quick-fill fields (NEVER sent to GanCook server)
  const [fillOpen, setFillOpen] = useState(false);
  const [localLlmKey, setLocalLlmKey] = useState('');
  const [localTgToken, setLocalTgToken] = useState('');
  const [localTgUid, setLocalTgUid] = useState('');

  useEffect(() => {
    return () => {
      if (tokenBoxTimerRef.current !== null) {
        window.clearTimeout(tokenBoxTimerRef.current);
      }
      if (snippetTimerRef.current !== null) {
        window.clearTimeout(snippetTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setSnippetCopied(false);
    if (snippetTimerRef.current !== null) {
      window.clearTimeout(snippetTimerRef.current);
      snippetTimerRef.current = null;
    }
  }, [connectTab, freshToken?.token]);

  // Expanded scope tags per token row
  const [expandedTokenId, setExpandedTokenId] = useState<string | null>(null);

  // Revoke Token confirm state
  const [revokeTarget, setRevokeTarget] = useState<ScopedApiTokenItem | null>(
    null,
  );
  const [revoking, setRevoking] = useState(false);

  // Recent Agent Activity collapsible timeline
  const [activityOpen, setActivityOpen] = useState(false);
  const [activityTouched, setActivityTouched] = useState(false);

  const loadData = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) setRefreshing(true);
    try {
      const res = await api.me.tokens();
      const nextTokens = Array.isArray(res.tokens) ? res.tokens : [];
      const nextLogs = Array.isArray(res.auditLogs) ? res.auditLogs : [];
      setTokens(nextTokens);
      setAuditLogs(nextLogs);
      if (!activityTouched && nextLogs.length > 0) {
        setActivityOpen(true);
      }
    } catch {
      // Keep previous list on transient network error
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [activityTouched]);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const apiOrigin = useMemo(
    () =>
      typeof window !== 'undefined'
        ? window.location.origin
        : 'https://gancook.example.com',
    [],
  );

  const openCreateSheet = () => {
    setTokenName('');
    setPreset('recorder');
    setSelectedScopes([...TOKEN_PRESET_SCOPES.recorder]);
    setCustomExpanded(false);
    setExpiry('90');
    setCreateOpen(true);
  };

  const handleSelectPreset = (nextPreset: BuiltinTokenPreset) => {
    setPreset(nextPreset);
    setSelectedScopes([...TOKEN_PRESET_SCOPES[nextPreset]]);
  };

  const handleToggleScope = (scope: string) => {
    setSelectedScopes((prev) => {
      const next = prev.includes(scope)
        ? prev.filter((s) => s !== scope)
        : [...prev, scope];
      setPreset(inferPresetFromScopes(next));
      return next;
    });
  };

  const handleCreateSubmit = async () => {
    const trimmed = tokenName.trim();
    if (!trimmed) {
      toast.error(t('agent.nameRequired'));
      return;
    }
    if (selectedScopes.length === 0) {
      toast.error(t('agent.needScope'));
      return;
    }
    if (creating) return;

    setCreating(true);
    try {
      const expiresInDays = expiry === 'never' ? null : Number(expiry);
      const res = await api.me.createToken({
        name: trimmed,
        preset,
        scopes: selectedScopes,
        expiresInDays,
      });
      setFreshToken({ token: res.token, item: res.item });
      setConnectTab('prompt');
      setFillOpen(false);
      setLocalLlmKey('');
      setLocalTgToken('');
      setLocalTgUid('');
      setCreateOpen(false);
      toast.success(t('agent.createdToast'));
      await loadData(false);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('err.network'));
    } finally {
      setCreating(false);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!revokeTarget || revoking) return;
    setRevoking(true);
    try {
      await api.me.revokeToken(revokeTarget.id);
      setRevokeTarget(null);
      toast.success(t('agent.revoked'));
      await loadData(false);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('err.network'));
    } finally {
      setRevoking(false);
    }
  };

  const quickConnectSnippet = useMemo(() => {
    if (!freshToken) return '';
    const llmKeyVal =
      localLlmKey.trim() ||
      (locale === 'zh'
        ? '<替换成你的模型_API_KEY_例如_DeepSeek>'
        : '<REPLACE_WITH_YOUR_MODEL_API_KEY>');
    const tgTokenVal =
      localTgToken.trim() ||
      (locale === 'zh'
        ? '<替换成你的_TELEGRAM_BOT_TOKEN_不接可留空>'
        : '<REPLACE_WITH_YOUR_TELEGRAM_BOT_TOKEN>');
    const tgUidVal =
      localTgUid.trim() ||
      (locale === 'zh'
        ? '<替换成你的_TELEGRAM_数字_USER_ID>'
        : '<REPLACE_WITH_YOUR_TELEGRAM_USER_ID>');

    if (connectTab === 'prompt') {
      const scopesStr = freshToken.item.scopes.join(', ');
      const presetName = t(`agent.preset.${normalizeTokenPreset(freshToken.item.preset)}`);
      const memberName = user?.name || 'Member';
      if (locale === 'zh') {
        return [
          `请帮我接入我的自托管家庭厨房应用 GanCook v2（${familyName} · 当前成员：${memberName}）。`,
          ``,
          `【1. 已生成的 GanCook 接入凭证（直接使用，无需修改）】`,
          `- 服务地址（GANCOOK_URL）：${apiOrigin}`,
          `- 个人密钥（GANCOOK_TOKEN）：${freshToken.token}`,
          `- 授权角色与范围：${presetName}（${scopesStr}）`,
          `- 原生 MCP 端点（Streamable HTTP）：${apiOrigin}/api/mcp（请求头 Authorization: Bearer ${freshToken.token}）`,
          `- 厨房上下文快照接口：GET ${apiOrigin}/api/v1/agent/context`,
          ``,
          `【2. 请先替换下面两处密钥后再发给我（仅用于你的 Agent 平台 / 私人 Bot）】`,
          `- 模型 API Key（推荐 deepseek-v4.1-flash-1214 或任意多模态模型）：${llmKeyVal}`,
          `- Telegram Bot Token（从 @BotFather 获取；如暂不接 Telegram 可删除此行）：${tgTokenVal}`,
          `- Telegram 本人数字 User ID（从 @userinfobot 获取，仅限单人私聊）：${tgUidVal}`,
          ``,
          `【3. 请按以下逻辑帮我完成接入】`,
          `1) 优先将 ${apiOrigin}/api/mcp 挂载为远程 MCP（Bearer Token 鉴权），或通过 REST/gancook CLI 接入；先调用一次 get_kitchen_context（或 GET /api/v1/agent/context）验证连通并向我汇报今日饭局与菜谱数量。`,
          `2) 若上面提供了 Telegram Bot Token，请帮我配置单人私聊随手拍接入（可选部署仓库自带的 gancook-agent 底座容器，或接入你当前的 Hermes / OpenClaw / WorkBuddy Telegram 通道）：`,
          `   - 仅处理私聊且发送者等于我的 Telegram User ID，忽略其他所有人与群聊；`,
          `   - 采用防撕裂批处理窗口：首条消息起算满 15 分钟（900s）且末尾安静 >= 10 分钟（600s）再一次性汇总图片/小票/文字并录入 GanCook（空闲窗口 0 模型调用，支持 /now 立刻结算、/drop 取消草稿）；`,
          `   - 所有写入操作携带唯一 Idempotency-Key 防重复录入，高置信度直接录入并回复 1 条精炼摘要，不确定时先向我确认。`,
          `3) 严格遵守最小权限：本密钥仅限本人日常查阅与记录，绝不尝试修改密码、存储配置或删除历史记录。`,
        ].join('\n');
      }
      return [
        `Please connect to my self-hosted family kitchen app GanCook v2 (${familyName} · Member: ${memberName}).`,
        ``,
        `[1. Ready-to-Use GanCook Credentials]`,
        `- Server URL (GANCOOK_URL): ${apiOrigin}`,
        `- Personal API Token (GANCOOK_TOKEN): ${freshToken.token}`,
        `- Granted Preset & Scopes: ${presetName} (${scopesStr})`,
        `- Native MCP Endpoint (Streamable HTTP): ${apiOrigin}/api/mcp (Header: Authorization: Bearer ${freshToken.token})`,
        `- Kitchen Context Snapshot: GET ${apiOrigin}/api/v1/agent/context`,
        ``,
        `[2. Replace These Placeholders Before Sending]`,
        `- Model API Key (e.g. deepseek-v4.1-flash-1214 or any vision LLM): ${llmKeyVal}`,
        `- Telegram Bot Token (from @BotFather; omit if not using Telegram): ${tgTokenVal}`,
        `- Telegram Numeric User ID (from @userinfobot, private chat only): ${tgUidVal}`,
        ``,
        `[3. Connection & Workflow Rules]`,
        `1) Add ${apiOrigin}/api/mcp as a remote Streamable HTTP MCP server (Bearer auth) or use REST / gancook CLI, then call get_kitchen_context to verify access and report today's meals & dish count.`,
        `2) If a Telegram Bot Token is provided, configure private-chat snap recording (via the companion gancook-agent Docker container or your Hermes / OpenClaw / WorkBuddy Telegram channel):`,
        `   - Accept private chat messages strictly from my Telegram User ID; ignore everyone else;`,
        `   - Batch window: wait 15m (900s) from first message AND >= 10m (600s) quiet after the last message before a single multimodal summary & write (0 LLM cost while idle; support /now and /drop);`,
        `   - Pass a deterministic Idempotency-Key on every write and ask before committing uncertain items.`,
        `3) Respect least-privilege boundaries: daily reads/logging only; never attempt admin/password/storage actions.`,
      ].join('\n');
    }

    if (connectTab === 'mcp') {
      return JSON.stringify(
        {
          mcpServers: {
            gancook: {
              url: `${apiOrigin}/api/mcp`,
              headers: {
                Authorization: `Bearer ${freshToken.token}`,
              },
            },
          },
        },
        null,
        2,
      );
    }
    if (connectTab === 'cli') {
      return `export GANCOOK_URL="${apiOrigin}" && export GANCOOK_TOKEN="${freshToken.token}" && gancook context`;
    }
    return [
      `GANCOOK_URL=${apiOrigin}`,
      `GANCOOK_TOKEN=${freshToken.token}`,
      `AGENT_MODE=direct_llm`,
      `TELEGRAM_BOT_TOKEN=${tgTokenVal}`,
      `TELEGRAM_ALLOWED_USER_ID=${tgUidVal}`,
      `LLM_BASE_URL=https://api.deepseek.com/v1`,
      `LLM_API_KEY=${llmKeyVal}`,
      `LLM_MODEL=deepseek-v4.1-flash-1214`,
      `BATCH_WINDOW_SECS=900`,
      `QUIET_GRACE_SECS=600`,
    ].join('\n');
  }, [apiOrigin, connectTab, familyName, freshToken, localLlmKey, localTgToken, localTgUid, locale, t, user?.name]);

  const handleCopyTokenBox = async () => {
    if (!freshToken || hasActiveTextSelection()) return;
    const ok = await copyTextToClipboard(freshToken.token);
    if (!ok) return;
    setTokenBoxCopied(true);
    setTokenBoxSeq((s) => s + 1);
    if (tokenBoxTimerRef.current !== null) {
      window.clearTimeout(tokenBoxTimerRef.current);
    }
    tokenBoxTimerRef.current = window.setTimeout(() => {
      setTokenBoxCopied(false);
    }, 1500);
  };

  const handleCopySnippetBox = async () => {
    if (!quickConnectSnippet || hasActiveTextSelection()) return;
    const ok = await copyTextToClipboard(quickConnectSnippet);
    if (!ok) return;
    setSnippetCopied(true);
    setSnippetSeq((s) => s + 1);
    if (snippetTimerRef.current !== null) {
      window.clearTimeout(snippetTimerRef.current);
    }
    snippetTimerRef.current = window.setTimeout(() => {
      setSnippetCopied(false);
    }, 1500);
  };

  const quickConnectHintKey =
    connectTab === 'prompt'
      ? 'agent.promptHint'
      : connectTab === 'mcp'
        ? 'agent.mcpHint'
        : connectTab === 'cli'
          ? 'agent.cliHint'
          : 'agent.tgHint';

  const snippetTagLabel =
    connectTab === 'prompt'
      ? 'AGENT PROMPT'
      : connectTab === 'mcp'
        ? 'MCP JSON'
        : connectTab === 'cli'
          ? 'SHELL CLI'
          : 'DOCKER .ENV';

  const recentLogs = useMemo(() => auditLogs.slice(0, 10), [auditLogs]);

  return (
    <>
      <Card variant="inset">
        {/* 1. Header Section */}
        <div className="space-y-3 px-4 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-[11px] border border-brand-wash-border bg-brand-wash text-brand-text shadow-[var(--sheen-top)]">
                <KeyIcon size={17} duotone />
              </span>
              <div className="min-w-0">
                <h2 className="text-[16px] font-semibold leading-6 tracking-[-0.015em] text-ink">
                  {t('agent.title')}
                </h2>
                <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">
                  {t('agent.subtitle')}
                </p>
              </div>
            </div>

            <Button
              variant="brand"
              size="sm"
              className="shrink-0"
              leadingIcon={<PlusIcon ref={createBtnHover.ref} size={14} />}
              onClick={openCreateSheet}
              {...createBtnHover.triggerProps}
            >
              {t('agent.createBtn')}
            </Button>
          </div>

          <div className="flex items-center gap-1.5 rounded-xl border border-hairline-soft bg-surface-muted/60 px-3 py-2 text-[11px] font-medium text-ink-secondary">
            <ShieldIcon size={13} className="shrink-0 text-success" />
            <span className="leading-snug">{t('agent.redlineNote')}</span>
          </div>
        </div>

        {/* 2. One-Time Plaintext Reveal Banner + Quick Connect Tabs */}
        <AnimatePresence initial={false}>
          {freshToken && (
            <m.div
              key="fresh-token-banner"
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
              animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: DURATIONS.base, ease: EASINGS.out }}
              className="bg-brand-wash/55 px-4 py-4"
            >
              <div className="space-y-3 rounded-2xl border border-brand-wash-border bg-surface p-3.5 shadow-[var(--shadow-elev-1)]">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <SparklesIcon size={14} className="shrink-0 text-brand-text" />
                      <span className="text-xs font-semibold text-ink">
                        {t('agent.revealTitle')}
                      </span>
                      <Badge
                        tone={presetBadgeTone(normalizeTokenPreset(freshToken.item.preset))}
                        size="xs"
                      >
                        {t(`agent.preset.${normalizeTokenPreset(freshToken.item.preset)}`)}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-ink-muted">
                      {t('agent.revealWarn')}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={t('common.close')}
                    onClick={() => setFreshToken(null)}
                    className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-muted transition-colors duration-150 hover:bg-surface-muted hover:text-ink"
                  >
                    <XIcon size={15} />
                  </button>
                </div>

                {/* Clickable-to-Copy Plaintext Token Box with Shimmer Sweep */}
                <div
                  className={cn(
                    'relative flex items-center gap-2 overflow-hidden rounded-xl border p-2.5',
                    'transition-[border-color,background-color,box-shadow] duration-150 ease-[var(--ease-out)]',
                    tokenBoxCopied
                      ? 'border-[var(--tone-success-border)] bg-success-bg/55'
                      : 'border-brand-wash-border bg-brand-wash/45 hover:border-brand-strong/70',
                  )}
                >
                  {tokenBoxCopied && (
                    <span
                      key={`tok-glint-${tokenBoxSeq}`}
                      aria-hidden="true"
                      className="gc-glint pointer-events-none absolute inset-0"
                    />
                  )}
                  <div
                    role="button"
                    tabIndex={0}
                    aria-label={
                      tokenBoxCopied ? t('common.copied') : t('common.copy')
                    }
                    onClick={() => void handleCopyTokenBox()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        void handleCopyTokenBox();
                      }
                    }}
                    className="relative z-10 min-w-0 flex-1 cursor-pointer rounded-md py-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
                  >
                    <code className="block break-all font-mono text-xs font-semibold text-ink">
                      {freshToken.token}
                    </code>
                  </div>
                  <div className="relative z-10 shrink-0">
                    <CopyButton
                      text={freshToken.token}
                      label={tokenBoxCopied ? t('common.copied') : t('common.copy')}
                    />
                  </div>
                </div>

                {/* Quick Connect Tabs (Agent Prompt / MCP / CLI / Docker .env) */}
                <div className="space-y-2.5 pt-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-ink">
                      {t('agent.connectTitle')}
                    </span>
                    <CopyButton
                      text={quickConnectSnippet}
                      label={
                        connectTab === 'prompt'
                          ? t('agent.copyPrompt')
                          : t('common.copy')
                      }
                    />
                  </div>

                  <Segmented<ConnectTab>
                    value={connectTab}
                    onChange={setConnectTab}
                    layoutId="agent-connect-tab"
                    size="sm"
                    ariaLabel={t('agent.connectTitle')}
                    options={[
                      { value: 'prompt', label: t('agent.tab.prompt') },
                      { value: 'mcp', label: t('agent.tab.mcp') },
                      { value: 'cli', label: t('agent.tab.cli') },
                      { value: 'telegram', label: t('agent.tab.telegram') },
                    ]}
                  />

                  <p className="text-[11px] leading-relaxed text-ink-muted">
                    {t(quickConnectHintKey)}
                  </p>

                  {(connectTab === 'prompt' || connectTab === 'telegram') && (
                    <div className="rounded-xl border border-hairline bg-surface-muted/45 px-3 py-2">
                      <button
                        type="button"
                        aria-expanded={fillOpen}
                        onClick={() => setFillOpen((v) => !v)}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 text-left text-[11px] font-medium text-ink-secondary hover:text-ink"
                      >
                        <span>{t('agent.promptFillToggle')}</span>
                        <ChevronRightIcon
                          size={13}
                          className={cn(
                            'shrink-0 transition-transform duration-150 ease-[var(--ease-out)]',
                            fillOpen && 'rotate-90',
                          )}
                        />
                      </button>

                      <AnimatePresence initial={false}>
                        {fillOpen && (
                          <m.div
                            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, height: 'auto' }}
                            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                            transition={SPRINGS.gentle}
                            className="overflow-hidden"
                          >
                            <div className="grid gap-2 pt-2.5">
                              <div>
                                <FieldLabel htmlFor="local-llm-key" className="text-[11px]">
                                  {t('agent.promptLlmKey')}
                                </FieldLabel>
                                <Input
                                  id="local-llm-key"
                                  type="password"
                                  autoComplete="off"
                                  value={localLlmKey}
                                  placeholder={t('agent.promptLlmKeyPh')}
                                  onChange={(e) => setLocalLlmKey(e.target.value)}
                                />
                              </div>
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                <div>
                                  <FieldLabel htmlFor="local-tg-token" className="text-[11px]">
                                    {t('agent.promptTgToken')}
                                  </FieldLabel>
                                  <Input
                                    id="local-tg-token"
                                    type="password"
                                    autoComplete="off"
                                    value={localTgToken}
                                    placeholder={t('agent.promptTgTokenPh')}
                                    onChange={(e) => setLocalTgToken(e.target.value)}
                                  />
                                </div>
                                <div>
                                  <FieldLabel htmlFor="local-tg-uid" className="text-[11px]">
                                    {t('agent.promptTgUid')}
                                  </FieldLabel>
                                  <Input
                                    id="local-tg-uid"
                                    inputMode="numeric"
                                    autoComplete="off"
                                    value={localTgUid}
                                    placeholder={t('agent.promptTgUidPh')}
                                    onChange={(e) => setLocalTgUid(e.target.value)}
                                  />
                                </div>
                              </div>
                            </div>
                          </m.div>
                        )}
                      </AnimatePresence>
                    </div>
                  )}

                  {/* Click-to-Copy Interactive Snippet Box (preserves drag selection + one-shot .gc-glint shimmer) */}
                  <div
                    role="button"
                    tabIndex={0}
                    aria-label={
                      snippetCopied
                        ? t('common.copied')
                        : `${t('common.copy')} ${snippetTagLabel}`
                    }
                    onClick={() => void handleCopySnippetBox()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        void handleCopySnippetBox();
                      }
                    }}
                    className={cn(
                      'group/code relative cursor-pointer overflow-hidden rounded-xl border bg-hero-dark',
                      'transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out)]',
                      'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]',
                      snippetCopied
                        ? 'border-[var(--tone-success-solid)] shadow-[0_0_0_1px_color-mix(in_srgb,var(--tone-success-solid)_35%,transparent)]'
                        : 'border-white/12 hover:border-brand/60 hover:shadow-[0_0_0_1px_color-mix(in_srgb,var(--brand-solid)_22%,transparent)]',
                    )}
                  >
                    {snippetCopied && (
                      <span
                        key={`snippet-glint-${snippetSeq}`}
                        aria-hidden="true"
                        className="gc-glint pointer-events-none absolute inset-0 z-20"
                      />
                    )}

                    {/* Micro Terminal Header Bar */}
                    <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-white/[0.04] px-3 py-1.5">
                      <span className="font-mono text-[10px] font-semibold tracking-[0.04em] text-[var(--ink-on-dark-muted)]">
                        {snippetTagLabel}
                      </span>

                      <AnimatePresence mode="popLayout" initial={false}>
                        {snippetCopied ? (
                          <m.span
                            key="snippet-copied"
                            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
                            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
                            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
                            transition={SPRINGS.snappy}
                            className="inline-flex items-center gap-1 rounded-full bg-success-bg/90 px-2 py-0.5 text-[10px] font-semibold text-success"
                          >
                            <CheckIcon size={11} strokeWidth={2.5} />
                            <span>{t('common.copied')}</span>
                          </m.span>
                        ) : (
                          <m.span
                            key="snippet-idle"
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            transition={{ duration: DURATIONS.instant }}
                            className="inline-flex items-center gap-1 text-[10px] font-medium text-[var(--ink-on-dark-muted)] transition-colors duration-150 group-hover/code:text-[var(--ink-on-dark)]"
                          >
                            <CopyIcon size={11} />
                            <span>
                              {locale === 'zh' ? '点击整块复制' : 'Click to copy'}
                            </span>
                          </m.span>
                        )}
                      </AnimatePresence>
                    </div>

                    <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words p-3 font-mono text-[11px] leading-relaxed text-[var(--ink-on-dark)]">
                      <code>{quickConnectSnippet}</code>
                    </pre>
                  </div>
                </div>
              </div>
            </m.div>
          )}
        </AnimatePresence>

        {/* 3. Active Personal Tokens List */}
        <div className="space-y-3 px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="shrink-0 text-xs font-semibold tracking-[0.01em] text-ink-secondary">
              {t('agent.activeTokens')}
            </span>
            <Badge tone="neutral" size="xs" className="font-mono tabular-nums">
              {tokens.length}
            </Badge>
            <div className="h-px flex-1 bg-hairline-soft" aria-hidden="true" />
            <button
              type="button"
              aria-label={t('common.retry')}
              disabled={refreshing}
              onClick={() => void loadData(true)}
              className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-muted transition-colors duration-150 hover:bg-surface-muted hover:text-ink disabled:opacity-45"
            >
              <RefreshCwIcon
                size={14}
                className={cn(refreshing && 'animate-spin')}
              />
            </button>
          </div>

          {loading ? (
            <div className="space-y-2">
              <Skeleton className="h-16 w-full rounded-xl" />
              <Skeleton className="h-16 w-full rounded-xl" />
            </div>
          ) : tokens.length === 0 ? (
            <div className="rounded-xl border border-dashed border-hairline bg-surface-muted/40 px-4 py-5 text-center">
              <p className="text-xs font-semibold text-ink-secondary">
                {t('agent.emptyTokens')}
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-ink-muted">
                {t('agent.emptyTokensHint')}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-hairline-soft rounded-2xl border border-hairline bg-surface">
              {tokens.map((tok) => {
                const normPreset = normalizeTokenPreset(tok.preset);
                const scopes = Array.isArray(tok.scopes) ? tok.scopes : [];
                const expiryInfo = getExpiryBadgeInfo(tok.expiresAt, t, timezone);
                const scopesExpanded = expandedTokenId === tok.id;

                return (
                  <div key={tok.id} className="space-y-2 px-3.5 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-semibold text-ink">
                            {tok.name}
                          </span>
                          <code className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
                            {tok.prefix}…
                          </code>
                          <Badge tone={presetBadgeTone(normPreset)} size="xs">
                            {t(`agent.preset.${normPreset}`)}
                          </Badge>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <button
                            type="button"
                            aria-expanded={scopesExpanded}
                            onClick={() =>
                              setExpandedTokenId(scopesExpanded ? null : tok.id)
                            }
                            className="inline-flex h-5 cursor-pointer items-center gap-1 rounded-md border border-hairline bg-surface-muted/80 px-1.5 font-mono text-[11px] font-medium tabular-nums text-ink-secondary transition-colors duration-150 hover:border-hairline-strong hover:text-ink"
                          >
                            <span>{t('agent.scopeCount', { n: scopes.length })}</span>
                            <ChevronRightIcon
                              size={11}
                              className={cn(
                                'transition-transform duration-150 ease-[var(--ease-out)]',
                                scopesExpanded && 'rotate-90',
                              )}
                            />
                          </button>

                          <Badge
                            tone={expiryInfo.tone}
                            size="xs"
                            shape="tag"
                            className="font-mono tabular-nums"
                          >
                            {expiryInfo.label}
                          </Badge>

                          <span className="font-mono tabular-nums text-ink-muted">
                            {tok.lastUsedAt
                              ? t('agent.lastUsedRel', {
                                  t: formatRelativeTime(tok.lastUsedAt, t, timezone),
                                })
                              : t('agent.neverUsed')}
                          </span>
                        </div>
                      </div>

                      <Button
                        variant="danger"
                        size="sm"
                        leadingIcon={<Trash2Icon size={13} />}
                        onClick={() => setRevokeTarget(tok)}
                      >
                        {t('token.revoke')}
                      </Button>
                    </div>

                    <AnimatePresence initial={false}>
                      {scopesExpanded && scopes.length > 0 && (
                        <m.div
                          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                          animate={reduceMotion ? { opacity: 1 } : { opacity: 1, height: 'auto' }}
                          exit={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                          transition={SPRINGS.gentle}
                          className="overflow-hidden"
                        >
                          <div className="flex flex-wrap gap-1 pt-1">
                            {scopes.map((sc) => (
                              <code
                                key={sc}
                                className="rounded-md border border-hairline-soft bg-surface-muted/70 px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary"
                              >
                                {sc}
                              </code>
                            ))}
                          </div>
                        </m.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 4. Recent Agent Activity Timeline (agent_audit_logs) */}
        <div>
          <button
            type="button"
            aria-expanded={activityOpen}
            onClick={() => {
              setActivityTouched(true);
              setActivityOpen((o) => !o);
            }}
            className="flex min-h-[50px] w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-100 hover:bg-surface-hover active:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--border-focus)]"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] border border-hairline bg-surface-muted/85 text-ink-secondary shadow-[var(--sheen-top)]">
                <ClipboardListIcon size={15} duotone />
              </span>
              <span className="truncate text-xs font-semibold text-ink">
                {t('agent.activityTitle')}
              </span>
              {recentLogs.length > 0 && (
                <Badge tone="neutral" size="xs" className="font-mono tabular-nums">
                  {t('agent.activityCount', { n: recentLogs.length })}
                </Badge>
              )}
            </div>
            <ChevronRightIcon
              size={16}
              className={cn(
                'shrink-0 text-ink-subtle transition-transform duration-150 ease-[var(--ease-out)]',
                activityOpen && 'rotate-90',
              )}
            />
          </button>

          <AnimatePresence initial={false}>
            {activityOpen && (
              <m.div
                initial={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                animate={reduceMotion ? { opacity: 1 } : { opacity: 1, height: 'auto' }}
                exit={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                transition={SPRINGS.gentle}
                className="overflow-hidden"
              >
                <div className="border-t border-hairline-soft px-4 pb-4 pt-3">
                  {recentLogs.length === 0 ? (
                    <p className="rounded-xl bg-surface-muted/45 px-3.5 py-3 text-center text-xs text-ink-muted">
                      {t('agent.activityEmpty')}
                    </p>
                  ) : (
                    <ol className="relative space-y-3 border-s border-hairline ps-4 ms-1.5">
                      {recentLogs.map((log) => {
                        const tone = auditStatusTone(log.status);
                        const isOk = tone === 'success';
                        return (
                          <li key={log.id} className="relative space-y-1">
                            <span
                              aria-hidden="true"
                              className={cn(
                                'absolute -start-[21px] top-1.5 size-2 rounded-full ring-2 ring-surface',
                                isOk
                                  ? 'bg-[var(--tone-success-solid)]'
                                  : 'bg-danger-solid',
                              )}
                            />
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-xs font-medium leading-snug text-ink">
                                {log.summary}
                              </p>
                              <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-muted">
                                {formatRelativeTime(log.createdAt, t, timezone)}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <code className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-secondary">
                                {log.action}
                              </code>
                              {log.tokenName && (
                                <Badge tone="neutral" size="xs" shape="tag">
                                  {log.tokenName}
                                </Badge>
                              )}
                              {!isOk && (
                                <Badge tone={tone} size="xs" shape="tag">
                                  {t(auditStatusLabelKey(log.status))}
                                </Badge>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </div>
              </m.div>
            )}
          </AnimatePresence>
        </div>
      </Card>

      {/* ===================================================================
          CREATE SCOPED API TOKEN SHEET
         =================================================================== */}
      <DialogSheet
        open={createOpen}
        onClose={() => !creating && setCreateOpen(false)}
        dismissible={!creating}
        size="lg"
        title={t('agent.sheetTitle')}
        description={t('agent.sheetDesc')}
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <Button
              variant="secondary"
              disabled={creating}
              onClick={() => setCreateOpen(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="brand"
              loading={creating}
              disabled={!tokenName.trim() || selectedScopes.length === 0}
              onClick={() => void handleCreateSubmit()}
            >
              {t('token.create')}
            </Button>
          </div>
        }
      >
        <div className="space-y-5">
          {/* Token Name */}
          <div>
            <FieldLabel htmlFor="agent-token-name">
              {t('agent.nameLabel')}
            </FieldLabel>
            <Input
              id="agent-token-name"
              maxLength={48}
              value={tokenName}
              placeholder={t('agent.namePh')}
              onChange={(e) => setTokenName(e.target.value)}
              onKeyDown={(e) => {
                if (isEnterSubmit(e)) void handleCreateSubmit();
              }}
            />
          </div>

          {/* 3 One-Click Preset Cards */}
          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-semibold text-ink">
                {t('agent.presetLabel')}
              </span>
              {preset === 'custom' && (
                <Badge tone="neutral" size="xs">
                  {t('agent.preset.custom')}
                </Badge>
              )}
            </div>

            <div className="space-y-2">
              {PRESET_ORDER.map((presetKey) => {
                const active = preset === presetKey;
                const scopeCount = TOKEN_PRESET_SCOPES[presetKey].length;
                return (
                  <button
                    key={presetKey}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleSelectPreset(presetKey)}
                    className={cn(
                      'gc-lift flex w-full cursor-pointer items-start gap-3 rounded-2xl border p-3.5 text-left',
                      'transition-[transform,border-color,background-color,box-shadow] duration-150 ease-[var(--ease-out)] active:scale-[0.985]',
                      'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
                      active
                        ? 'border-brand-strong bg-brand-wash/65 shadow-[var(--sheen-top),var(--shadow-elev-1)]'
                        : 'border-hairline bg-surface hover:border-hairline-strong hover:bg-surface-hover',
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors duration-150',
                        active
                          ? 'border-brand-strong bg-brand text-brand-fg'
                          : 'border-hairline-strong bg-surface',
                      )}
                    >
                      {active && <CheckIcon size={12} strokeWidth={2.6} />}
                    </span>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold text-ink">
                          {t(`agent.preset.${presetKey}`)}
                        </span>
                        {presetKey === 'recorder' && (
                          <Badge tone="brand" size="xs">
                            {t('agent.preset.recorderBadge')}
                          </Badge>
                        )}
                        <Badge
                          tone={presetBadgeTone(presetKey)}
                          size="xs"
                          shape="tag"
                          className="ms-auto font-mono tabular-nums"
                        >
                          {t('agent.scopeCount', { n: scopeCount })}
                        </Badge>
                      </div>
                      <p className="text-xs leading-relaxed text-ink-muted">
                        {t(`agent.preset.${presetKey}Desc`)}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Expandable Individual Scopes Checkboxes */}
          <div className="overflow-hidden rounded-2xl border border-hairline bg-surface">
            <button
              type="button"
              aria-expanded={customExpanded}
              onClick={() => setCustomExpanded((prev) => !prev)}
              className="flex min-h-[46px] w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors duration-100 hover:bg-surface-hover"
            >
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-ink">
                  {t('agent.customScopesToggle')}
                </span>
                <Badge
                  tone={preset === 'custom' ? 'brand' : 'neutral'}
                  size="xs"
                  className="font-mono tabular-nums"
                >
                  {t('agent.scopesSelected', { n: selectedScopes.length })}
                </Badge>
              </div>
              <ChevronRightIcon
                size={15}
                className={cn(
                  'shrink-0 text-ink-subtle transition-transform duration-150 ease-[var(--ease-out)]',
                  customExpanded && 'rotate-90',
                )}
              />
            </button>

            <AnimatePresence initial={false}>
              {customExpanded && (
                <m.div
                  initial={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                  animate={reduceMotion ? { opacity: 1 } : { opacity: 1, height: 'auto' }}
                  exit={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                  transition={SPRINGS.gentle}
                  className="overflow-hidden"
                >
                  <div className="grid grid-cols-1 gap-1.5 border-t border-hairline-soft p-3 sm:grid-cols-2">
                    {ALL_TOKEN_SCOPES.map((scope) => {
                      const checked = selectedScopes.includes(scope);
                      return (
                        <button
                          key={scope}
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          onClick={() => handleToggleScope(scope)}
                          className={cn(
                            'flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left',
                            'transition-[background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98]',
                            checked
                              ? 'border-brand-wash-border bg-brand-wash/50'
                              : 'border-hairline-soft bg-surface hover:border-hairline hover:bg-surface-hover',
                          )}
                        >
                          <span
                            aria-hidden="true"
                            className={cn(
                              'flex size-4 shrink-0 items-center justify-center rounded border transition-colors duration-150',
                              checked
                                ? 'border-brand-strong bg-brand text-brand-fg'
                                : 'border-input-border bg-surface',
                            )}
                          >
                            {checked && <CheckIcon size={11} strokeWidth={2.8} />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-semibold text-ink">
                              {t(`agent.scope.${scope}`)}
                            </span>
                            <code className="block truncate font-mono text-[10px] text-ink-muted">
                              {scope}
                            </code>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </m.div>
              )}
            </AnimatePresence>
          </div>

          {/* Expiry Picker */}
          <div className="space-y-2">
            <span className="block text-sm font-semibold text-ink">
              {t('agent.expiryLabel')}
            </span>
            <Segmented<ExpiryOption>
              value={expiry}
              onChange={setExpiry}
              layoutId="agent-token-expiry-pill"
              size="sm"
              ariaLabel={t('agent.expiryLabel')}
              options={[
                { value: '30', label: t('agent.expiry.30') },
                { value: '90', label: t('agent.expiry.90') },
                { value: '365', label: t('agent.expiry.365') },
                { value: 'never', label: t('agent.expiry.never') },
              ]}
            />
          </div>
        </div>
      </DialogSheet>

      {/* ===================================================================
          REVOKE PERSONAL TOKEN CONFIRM SHEET
         =================================================================== */}
      <DialogSheet
        open={Boolean(revokeTarget)}
        onClose={() => !revoking && setRevokeTarget(null)}
        dismissible={!revoking}
        title={t('agent.revokeTitle')}
        description={
          revokeTarget
            ? t('agent.revokeConfirm', { name: revokeTarget.name })
            : undefined
        }
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <Button
              variant="secondary"
              disabled={revoking}
              onClick={() => setRevokeTarget(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              loading={revoking}
              onClick={() => void handleConfirmRevoke()}
            >
              {t('token.revoke')}
            </Button>
          </div>
        }
      >
        {revokeTarget && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-hairline bg-surface-muted/60 px-3.5 py-2.5">
            <span className="text-sm font-semibold text-ink">
              {revokeTarget.name}
            </span>
            <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-xs text-ink-secondary">
              {revokeTarget.prefix}…
            </code>
            <Badge
              tone={presetBadgeTone(normalizeTokenPreset(revokeTarget.preset))}
              size="xs"
            >
              {t(`agent.preset.${normalizeTokenPreset(revokeTarget.preset)}`)}
            </Badge>
          </div>
        )}
      </DialogSheet>
    </>
  );
}
