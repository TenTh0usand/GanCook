import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import {
  CheckIcon,
  ChevronRightIcon,
  ClipboardListIcon,
  PlusIcon,
  RefreshCwIcon,
  SecretEyeIcon as AnimatedSecretEyeIcon,
  ShieldIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
  useIconHover,
} from '@/components/icons';
import {
  Badge,
  Button,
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
import { DURATIONS, EASINGS, SPRINGS, useLiveReducedMotion } from '@/lib/motion';
import type {
  AgentAuditLogItem,
  ScopedApiTokenItem,
  TokenPreset,
} from '@/lib/types';

export const ALL_TOKEN_SCOPES = [
  'read:all',
  'write:prep',
  'write:photos',
  'write:media',
  'write:orders',
  'write:duties',
  'write:outing',
  'write:reviews',
  'write:dishes:create',
  'write:dishes:edit',
  'write:prep_menu',
  'write:drinks',
  'write:journals',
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
    'write:media',
    'write:orders',
    'write:duties',
    'write:outing',
    'write:reviews',
    'write:dishes:create',
    'write:prep_menu',
    'write:drinks',
    'write:journals',
    'write:meals:create',
    'delete:own_recent',
  ],
  manager: [
    'read:all',
    'write:prep',
    'write:photos',
    'write:media',
    'write:orders',
    'write:duties',
    'write:outing',
    'write:reviews',
    'write:dishes:create',
    'write:dishes:edit',
    'write:prep_menu',
    'write:drinks',
    'write:journals',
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

export function maskSecretToken(secret: string): string {
  const s = secret.trim();
  if (!s) return '';
  if (s.length <= 10) return '••••••••••••';
  const head = s.slice(0, Math.min(6, Math.floor(s.length / 4)));
  const tail = s.slice(-4);
  return `${head}••••••••••••${tail}`;
}

export function SecretEyeIcon({ revealed }: { revealed: boolean }) {
  return <AnimatedSecretEyeIcon revealed={revealed} size={15} />;
}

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

export function ApiAccessSection() {
  const { timezone, user, familyName } = useApp();
  const { locale, t } = useI18n();
  const toast = useToast();
  const reduceMotion = useLiveReducedMotion();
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

  // One-Time Token Banner (Masked by default!) + Quick Connect Tabs
  const [freshToken, setFreshToken] = useState<{
    token: string;
    item: ScopedApiTokenItem;
  } | null>(null);
  const [revealSecret, setRevealSecret] = useState(false);
  const [connectTab, setConnectTab] = useState<ConnectTab>('prompt');

  // Optional client-only quick-fill fields (NEVER sent to GanCook server)
  const [fillOpen, setFillOpen] = useState(false);
  const [localLlmKey, setLocalLlmKey] = useState('');
  const [localTgToken, setLocalTgToken] = useState('');
  const [localTgUid, setLocalTgUid] = useState('');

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
      setRevealSecret(false);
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
          `1) 优先将 ${apiOrigin}/api/mcp 挂载为远程 MCP（Bearer Token 鉴权，共 24 个工具），或通过 REST/gancook CLI 接入；先调用一次 get_kitchen_context（或 GET /api/v1/agent/context）与 list_fridge_items 验证连通并向我汇报今日饭局、冰箱库存、正式菜谱、预备菜单与饮品数量。`,
          `2) 冰箱 / 冷库食材双模式批量入库（MCP: list_fridge_items / batch_add_fridge_items / update_fridge_item，单次上限 50 项，超过请分批）：当我在 Telegram 发送买菜合照或食材清单时，识别出每项食材名称、品类、存放分区（freezer/chilled/crisper/door/pantry）和数量并批量入库（不传 expiresAt 时后端按品类与分区自动推算保质期）：`,
          `   - 模式一（实拍抠图优先）：从合照中裁切并抠出独立透明底食材图（去掉多余底部留白），通过 imageBase64 或 POST ${apiOrigin}/api/v1/media 返回的 mediaAssetId 随 batch_add_fridge_items(source="agent_crop") 入库，前端会自动为其添加模切白边并整齐落位；`,
          `   - 模式二（系统高清贴图映射）：若无法抠图或仅发文字/小票，识图认出食材后直接填入内置 40 款高清贴图键 stickerKey（如 tomato/broccoli/bok_choy/beef/pork/chicken/fish/shrimp/egg/milk/apple/strawberry/dumplings/soy 等）批量入库；平时消耗/延期/移区可调用 update_fridge_item（支持 extendDays / status="consumed"|"in_stock"|"discarded"）。`,
          `3) 预备菜单全权管理（write:prep_menu）：你默认拥有预备菜单（愿望单 wishlist / 学习中 learning / 已学会 learned）的完整增删改权限（MCP: list_prep_dishes / create_prep_dish / update_prep_dish / delete_prep_dish）。录入或更新预备菜时，若我没有提供实拍照片，请务必生成配图或绘制一张暖米色调、简洁干净的自包含手绘安全 SVG（填入 svgContent / svgImage，viewBox="0 0 320 240"，严禁 <script>、on*=、<foreignObject> 或任何外部链接）；正式菜谱转正仅限管理员在网页端操作，切勿擅自改写 menuStage 为 formal。`,
          `4) 照片意图分流与实况照片底座（write:photos / write:media / write:journals）：`,
          `   - 【发今天或某天做的饭/聚餐成品照 → 优先挂入饭局相册】：先查对应日期饭局（list_meals / get_meal_detail，若无则可创建），将照片通过 POST ${apiOrigin}/api/v1/media 上传拿到 mediaAssetId 后调用 MCP add_meal_photo 挂到该顿饭的「这顿的照片」，严禁未征求同意擅自改写成《尚膳司手札》长文；仅当用户明确要求同时归档进手札时，才额外调用 create_journal(section="shouza", noteType="daily") 记入「每日做饭」。`,
          `   - 【写做法心得 / 练菜复盘 / 厨房技巧 → 《尚膳司手札》】：调用 create_journal(section="shouza")，并务必填写准确分类 noteType（daily=每日做饭 / recipe=食谱心得 / practice=练菜复盘 / tip=厨房技巧），关联对应 dishIds。`,
          `   - 【外出探店 / 餐馆打卡 → 《天子食经》】：调用 create_journal(section="shijing")，支持同店多次探访、评分与人均记录。`,
          `   - 【⚠️ Telegram 实况照片防压缩警示】：Telegram 常规/HD 发图会自动压缩并彻底剥离实况视频轨（变成纯静态 JPEG）！如需保留实况动态效果，必须以「文件（原图不压缩 / Send as File）」发送 Android 动态照片原图，或同时发送「封面图 + MOV/MP4 短视频」配对，再通过 POST ${apiOrigin}/api/v1/media 上传获得实况 mediaAssetId 并挂载到饭局（add_meal_photo）、食记或菜品相册。若收到用户常规压缩发来的纯静态图却提到「实况/动态」，请主动温馨提醒其改用「文件/原图」或「封面+视频」重发。`,
          `5) 若上面提供了 Telegram Bot Token，请帮我配置单人私聊随手拍接入（可选部署仓库自带的 gancook-agent 底座容器，或接入你当前的 Hermes / OpenClaw / WorkBuddy Telegram 通道）：`,
          `   - 仅处理私聊且发送者等于我的 Telegram User ID，忽略其他所有人与群聊；`,
          `   - 采用防撕裂批处理窗口：首条消息起算满 15 分钟（900s）且末尾安静 >= 10 分钟（600s）再一次性汇总图片/实况视频/小票/文字并录入 GanCook（空闲窗口 0 模型调用，支持 /now 立刻结算、/drop 取消草稿）；`,
          `   - 所有写入操作携带唯一 Idempotency-Key 防重复录入，高置信度直接录入并回复 1 条精炼摘要，不确定时先向我确认。`,
          `6) 严格遵守最小权限：本密钥仅限本人日常查阅与记录、冰箱库存与预备菜单管理，绝不尝试修改密码、存储配置、越权转正或删除他人正式历史记录。`,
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
        `1) Add ${apiOrigin}/api/mcp as a remote Streamable HTTP MCP server (Bearer auth, 24 built-in tools) or use REST / gancook CLI, then call get_kitchen_context and list_fridge_items to verify access and report today's meals, fridge stock, formal/prep dishes, and drinks.`,
        `2) Fridge / Cold Storage Dual-Mode Ingestion (MCP: list_fridge_items / batch_add_fridge_items / update_fridge_item, max 50 items per call — chunk larger batches): When I send grocery group photos or shopping lists via Telegram, identify each item's name, category, zone (freezer/chilled/crisper/door/pantry), and quantity (omitting expiresAt auto-estimates shelf life):`,
        `   - Mode A (Real cutout photo): Crop/cut out each ingredient on a clean transparent background and pass imageBase64 or mediaAssetId from POST ${apiOrigin}/api/v1/media via batch_add_fridge_items(source="agent_crop"); the fridge UI renders a die-cut white outline automatically.`,
        `   - Mode B (Built-in 40 HD Stickers): When cropping is unnecessary or from receipts/text, set stickerKey to one of the 40 built-in HD keys (e.g. tomato, broccoli, bok_choy, beef, pork, chicken, fish, shrimp, egg, milk, apple, strawberry, dumplings, soy). Use update_fridge_item for consumption, zone moves, or extendDays.`,
        `3) Prep Menu Full CRUD (write:prep_menu): You have full create/read/update/delete authority over the prep menu (wishlist / learning / learned) via list_prep_dishes, create_prep_dish, update_prep_dish, and delete_prep_dish. Whenever creating or updating a prep dish without a real photo, you MUST generate a dish illustration or craft a warm, minimalist self-contained safe hand-drawn SVG (svgContent / svgImage, viewBox="0 0 320 240", strictly no <script>, on*= handlers, <foreignObject>, or external URLs). Only an interactive admin session may promote a prep dish to the formal menu.`,
        `4) Photo Intent Routing & Live Photos (write:photos / write:media / write:journals):`,
        `   - [Meal photos cooked/eaten on a date -> Meal Photo Wall first]: Locate or create the meal via list_meals / get_meal_detail, upload the media via POST ${apiOrigin}/api/v1/media to get a mediaAssetId, and attach it to the meal's photo wall using MCP add_meal_photo. Do NOT silently turn meal photos into a long-form Kitchen Note; only create an additional Kitchen Note with section="shouza" and noteType="daily" when explicitly requested.`,
        `   - [Cooking reflections / practice reviews / kitchen tips -> Kitchen Notes]: Use create_journal(section="shouza") with the exact noteType ("daily" | "recipe" | "practice" | "tip") and linked dishIds.`,
        `   - [Dining out / restaurant visits -> Royal Dining]: Use create_journal(section="shijing") (multiple visits per venue supported).`,
        `   - [WARNING — Telegram Live Photo Compression]: Standard/HD Telegram photo sending strips the embedded Live Photo video track into a static JPEG! To preserve Live Photos, send Android Motion Photo originals "As File" (uncompressed) or send a paired cover image + MOV/MP4 clip, upload via POST ${apiOrigin}/api/v1/media to obtain a Live Photo mediaAssetId, and attach via add_meal_photo or journal/dish APIs. If you receive a compressed static photo when the user expects a Live Photo, proactively remind them to resend as an uncompressed file or image+video pair.`,
        `5) If a Telegram Bot Token is provided, configure private-chat snap recording (via the companion gancook-agent Docker container or your Hermes / OpenClaw / WorkBuddy Telegram channel):`,
        `   - Accept private chat messages strictly from my Telegram User ID; ignore everyone else;`,
        `   - Batch window: wait 15m (900s) from first message AND >= 10m (600s) quiet after the last message before a single multimodal summary & write (0 LLM cost while idle; support /now and /drop);`,
        `   - Pass a deterministic Idempotency-Key on every write and ask before committing uncertain items.`,
        `6) Respect least-privilege boundaries: daily reads/logging, fridge stock, and prep-menu management only; never attempt admin/password/storage actions or unauthorized promotion.`,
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

  const displayedToken = useMemo(() => {
    if (!freshToken) return '';
    return revealSecret ? freshToken.token : maskSecretToken(freshToken.token);
  }, [freshToken, revealSecret]);

  const displayedSnippet = useMemo(() => {
    if (!freshToken || !quickConnectSnippet) return '';
    if (revealSecret) return quickConnectSnippet;
    let masked = quickConnectSnippet.split(freshToken.token).join(maskSecretToken(freshToken.token));
    if (localLlmKey.trim()) {
      masked = masked.split(localLlmKey.trim()).join(maskSecretToken(localLlmKey.trim()));
    }
    if (localTgToken.trim()) {
      masked = masked.split(localTgToken.trim()).join(maskSecretToken(localTgToken.trim()));
    }
    return masked;
  }, [freshToken, localLlmKey, localTgToken, quickConnectSnippet, revealSecret]);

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
      <section className="space-y-4 border-t border-hairline pt-6" data-api-access-section="true">
        {/* 1. Flat Header Section */}
        <div className="space-y-2.5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-[19px] font-bold leading-[26px] tracking-[-0.02em] text-ink">
                {t('agent.title')}
              </h2>
              <p className="mt-0.5 text-[13px] leading-relaxed text-ink-muted">
                {t('agent.subtitle')}
              </p>
            </div>

            <Button
              variant="primary"
              size="md"
              className="shrink-0 px-4 text-[14px]"
              leadingIcon={<PlusIcon ref={createBtnHover.ref} size={15} />}
              onClick={openCreateSheet}
              {...createBtnHover.activationProps}
            >
              {t('agent.createBtn')}
            </Button>
          </div>

          <div className="flex items-start gap-2 rounded-[14px] bg-surface-muted/75 px-3.5 py-2.5 text-[12px] leading-relaxed text-ink-secondary">
            <ShieldIcon size={14} className="mt-0.5 shrink-0 text-success" />
            <span>{t('agent.redlineNote')}</span>
          </div>
        </div>

        {/* 2. One-Time Token Banner (Masked by Default) + Quick Connect */}
        <AnimatePresence initial={false}>
          {freshToken && (
            <m.div
              key="fresh-token-banner"
              data-api-secret-banner="true"
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
              animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: DURATIONS.base, ease: EASINGS.out }}
              className="space-y-3.5 rounded-[18px] border border-brand-wash-border bg-brand-wash/45 p-4"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <SparklesIcon size={14} className="shrink-0 text-brand-text" />
                    <span className="text-[14px] font-semibold text-ink">
                      {t('agent.revealTitle')}
                    </span>
                    <Badge
                      tone={presetBadgeTone(normalizeTokenPreset(freshToken.item.preset))}
                      size="xs"
                    >
                      {t(`agent.preset.${normalizeTokenPreset(freshToken.item.preset)}`)}
                    </Badge>
                  </div>
                  <p className="text-[12px] leading-relaxed text-ink-muted">
                    {t('agent.revealWarn')}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={t('common.close')}
                  onClick={() => setFreshToken(null)}
                  className="-mr-1.5 -mt-1.5 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-muted transition-colors duration-150 hover:bg-surface-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
                >
                  <XIcon size={16} />
                </button>
              </div>

              {/* Pure Read-Only Masked Token Display + Native >=44x44 Show/Hide & Copy Buttons */}
              <div
                data-api-secret-box="true"
                className="space-y-2.5 rounded-[14px] border border-hairline bg-surface p-3"
              >
                <code
                  data-api-secret-value="true"
                  data-masked={revealSecret ? 'false' : 'true'}
                  className={cn(
                    'block break-all font-mono text-[12.5px] leading-relaxed font-semibold text-ink',
                    revealSecret ? 'select-all' : 'select-none',
                  )}
                >
                  {displayedToken}
                </code>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-api-secret-toggle="true"
                    aria-pressed={revealSecret}
                    aria-label={
                      revealSecret
                        ? locale === 'zh'
                          ? '隐藏密钥'
                          : 'Hide token'
                        : locale === 'zh'
                          ? '显示密钥'
                          : 'Reveal token'
                    }
                    onClick={() => setRevealSecret((v) => !v)}
                    className="group/eye inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]"
                  >
                    <span
                      data-press-inner="true"
                      className="inline-flex h-[36px] items-center gap-1.5 rounded-full border border-hairline bg-surface-muted/75 px-3.5 text-[12.5px] font-medium text-ink-secondary transition-[border-color,color,transform,scale] duration-100 ease-[var(--ease-out)] group-hover/eye:border-hairline-strong group-hover/eye:text-ink group-active/eye:scale-[0.94] motion-reduce:group-active/eye:scale-100"
                    >
                      <SecretEyeIcon revealed={revealSecret} />
                      <span>
                        {revealSecret
                          ? locale === 'zh'
                            ? '隐藏'
                            : 'Hide'
                          : locale === 'zh'
                            ? '显示'
                            : 'Show'}
                      </span>
                    </span>
                  </button>

                  <CopyButton
                    text={freshToken.token}
                    label={t('common.copy')}
                  />
                </div>
              </div>

              {!revealSecret && (
                <p className="text-[11.5px] leading-relaxed text-ink-muted">
                  {locale === 'zh'
                    ? '为防肩窥，密钥与配置代码默认遮蔽；点「复制」将复制完整明文，或点「显示」核对。'
                    : 'Masked by default for privacy — Copy still copies the full secret, or tap Show to inspect.'}
                </p>
              )}

              {/* Quick Connect Tabs (Agent Prompt / MCP / CLI / Docker .env) */}
              <div className="space-y-2.5 border-t border-hairline-soft pt-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold text-ink">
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

                <p className="text-[12px] leading-relaxed text-ink-muted">
                  {t(quickConnectHintKey)}
                </p>

                {(connectTab === 'prompt' || connectTab === 'telegram') && (
                  <div className="rounded-[14px] border border-hairline bg-surface/80 px-3">
                    <button
                      type="button"
                      aria-expanded={fillOpen}
                      onClick={() => setFillOpen((v) => !v)}
                      className="flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-2 text-left text-[12px] font-medium text-ink-secondary hover:text-ink"
                    >
                      <span>{t('agent.promptFillToggle')}</span>
                      <ChevronRightIcon
                        size={14}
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
                          <div className="grid gap-2.5 pb-3 pt-1">
                            <div>
                              <FieldLabel htmlFor="local-llm-key" className="text-[12px]">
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
                                <FieldLabel htmlFor="local-tg-token" className="text-[12px]">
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
                                <FieldLabel htmlFor="local-tg-uid" className="text-[12px]">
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

                {/* Read-Only Scrollable Snippet Box (Masked Preview; use Copy button above for full plaintext) */}
                <div className="overflow-hidden rounded-[14px] border border-white/12 bg-hero-dark">
                  <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-white/[0.04] px-3 py-2">
                    <span className="font-mono text-[10.5px] font-semibold tracking-[0.04em] text-[var(--ink-on-dark-muted)]">
                      {snippetTagLabel}
                    </span>
                    <span className="text-[10.5px] font-medium text-[var(--ink-on-dark-muted)]">
                      {revealSecret
                        ? locale === 'zh'
                          ? '明文预览'
                          : 'Plaintext'
                        : locale === 'zh'
                          ? '密钥已遮蔽'
                          : 'Secret masked'}
                    </span>
                  </div>

                  <pre
                    data-api-snippet-preview="true"
                    className="max-h-64 overflow-auto whitespace-pre-wrap break-words p-3 font-mono text-[11px] leading-relaxed text-[var(--ink-on-dark)]"
                  >
                    <m.code
                      key={`snippet-${connectTab}`}
                      initial={reduceMotion ? false : { opacity: 0.72, y: 3 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={
                        reduceMotion
                          ? { duration: 0.08 }
                          : { duration: 0.15, ease: EASINGS.out }
                      }
                      className="block"
                    >
                      {displayedSnippet}
                    </m.code>
                  </pre>
                </div>
              </div>
            </m.div>
          )}
        </AnimatePresence>

        {/* 3. Active Personal Tokens — Flat Hairline List */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-semibold text-ink-secondary">
                {t('agent.activeTokens')}
              </span>
              <span className="text-[12px] font-semibold tabular-nums text-ink-muted">
                {tokens.length}
              </span>
            </div>
            <button
              type="button"
              aria-label={t('common.retry')}
              disabled={refreshing}
              onClick={() => void loadData(true)}
              className="-mr-2 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-muted transition-colors duration-150 hover:bg-surface-muted hover:text-ink disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
            >
              <RefreshCwIcon
                size={15}
                className={cn(refreshing && 'animate-spin motion-reduce:animate-none')}
              />
            </button>
          </div>

          {loading ? (
            <div className="space-y-2">
              <Skeleton className="h-16 w-full rounded-xl" />
              <Skeleton className="h-16 w-full rounded-xl" />
            </div>
          ) : tokens.length === 0 ? (
            <div className="rounded-[16px] bg-surface-muted/55 px-4 py-6 text-center">
              <p className="text-[14px] font-semibold text-ink-secondary">
                {t('agent.emptyTokens')}
              </p>
              <p className="mt-1 text-[12px] leading-relaxed text-ink-muted">
                {t('agent.emptyTokensHint')}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-hairline-soft border-y border-hairline">
              {tokens.map((tok) => {
                const normPreset = normalizeTokenPreset(tok.preset);
                const scopes = Array.isArray(tok.scopes) ? tok.scopes : [];
                const expiryInfo = getExpiryBadgeInfo(tok.expiresAt, t, timezone);
                const scopesExpanded = expandedTokenId === tok.id;

                return (
                  <div key={tok.id} className="space-y-1.5 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-[15px] font-semibold text-ink">
                            {tok.name}
                          </span>
                          <code className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
                            {tok.prefix}••••
                          </code>
                          <Badge tone={presetBadgeTone(normPreset)} size="xs">
                            {t(`agent.preset.${normPreset}`)}
                          </Badge>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px]">
                          <button
                            type="button"
                            aria-expanded={scopesExpanded}
                            onClick={() =>
                              setExpandedTokenId(scopesExpanded ? null : tok.id)
                            }
                            className="-my-1.5 -ms-1 inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center px-1 focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
                          >
                            <span className="inline-flex h-6 items-center gap-1 rounded-full bg-surface-muted px-2 text-[11px] font-medium tabular-nums text-ink-secondary transition-colors hover:text-ink">
                              <span>{t('agent.scopeCount', { n: scopes.length })}</span>
                              <ChevronRightIcon
                                size={11}
                                className={cn(
                                  'transition-transform duration-150 ease-[var(--ease-out)]',
                                  scopesExpanded && 'rotate-90',
                                )}
                              />
                            </span>
                          </button>

                          <Badge
                            tone={expiryInfo.tone}
                            size="xs"
                            shape="tag"
                            className="tabular-nums"
                          >
                            {expiryInfo.label}
                          </Badge>

                          <span className="tabular-nums text-ink-muted">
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
                        size="md"
                        className="shrink-0 px-3.5 text-[13px]"
                        leadingIcon={<Trash2Icon size={14} />}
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
                          <div className="flex flex-wrap gap-1.5 pb-1 pt-0.5">
                            {scopes.map((sc) => (
                              <code
                                key={sc}
                                className="rounded-md bg-surface-muted px-2 py-0.5 font-mono text-[10.5px] text-ink-secondary"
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

        {/* 4. Recent Agent Activity Timeline — Flat Collapsible Section */}
        <div className="border-b border-hairline">
          <button
            type="button"
            aria-expanded={activityOpen}
            onClick={() => {
              setActivityTouched(true);
              setActivityOpen((o) => !o);
            }}
            className="flex min-h-[48px] w-full cursor-pointer items-center justify-between gap-3 py-2 text-left transition-colors duration-150 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <ClipboardListIcon size={16} duotone className="shrink-0 text-ink-muted" />
              <span className="truncate text-[14px] font-semibold text-ink">
                {t('agent.activityTitle')}
              </span>
              {recentLogs.length > 0 && (
                <span className="text-[12px] font-medium tabular-nums text-ink-muted">
                  {t('agent.activityCount', { n: recentLogs.length })}
                </span>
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
                <div className="border-t border-hairline-soft pb-4 pt-3">
                  {recentLogs.length === 0 ? (
                    <p className="rounded-[12px] bg-surface-muted/50 px-3.5 py-3 text-center text-[12px] text-ink-muted">
                      {t('agent.activityEmpty')}
                    </p>
                  ) : (
                    <ol className="relative ms-1.5 space-y-3 border-s border-hairline ps-4">
                      {recentLogs.map((log) => {
                        const tone = auditStatusTone(log.status);
                        const isOk = tone === 'success';
                        return (
                          <li key={log.id} className="relative space-y-1">
                            <span
                              aria-hidden="true"
                              className={cn(
                                'absolute -start-[21px] top-1.5 size-2 rounded-full ring-2 ring-canvas',
                                isOk
                                  ? 'bg-[var(--tone-success-solid)]'
                                  : 'bg-danger-solid',
                              )}
                            />
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-[13px] font-medium leading-snug text-ink">
                                {log.summary}
                              </p>
                              <span className="shrink-0 text-[11px] tabular-nums text-ink-muted">
                                {formatRelativeTime(log.createdAt, t, timezone)}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <code className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-ink-secondary">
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
      </section>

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
              variant="primary"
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

          {/* 3 One-Click Preset Options */}
          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[14px] font-semibold text-ink">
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
                      'flex min-h-[56px] w-full cursor-pointer items-start gap-3 rounded-[16px] border p-3.5 text-left',
                      'transition-[transform,border-color,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.985]',
                      'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
                      active
                        ? 'border-brand-strong bg-brand-wash/55'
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
                        <span className="text-[14px] font-semibold text-ink">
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
                          className="ms-auto tabular-nums"
                        >
                          {t('agent.scopeCount', { n: scopeCount })}
                        </Badge>
                      </div>
                      <p className="text-[12px] leading-relaxed text-ink-muted">
                        {t(`agent.preset.${presetKey}Desc`)}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Expandable Individual Scopes Checkboxes */}
          <div className="overflow-hidden rounded-[16px] border border-hairline bg-surface">
            <button
              type="button"
              aria-expanded={customExpanded}
              onClick={() => setCustomExpanded((prev) => !prev)}
              className="flex min-h-[48px] w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors duration-100 hover:bg-surface-hover"
            >
              <div className="flex items-center gap-2">
                <span className="text-[13px] font-semibold text-ink">
                  {t('agent.customScopesToggle')}
                </span>
                <Badge
                  tone={preset === 'custom' ? 'brand' : 'neutral'}
                  size="xs"
                  className="tabular-nums"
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
                            'flex min-h-[46px] cursor-pointer items-center gap-2.5 rounded-[12px] border px-3 py-2 text-left',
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
                            <span className="block truncate text-[12.5px] font-semibold text-ink">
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
            <span className="block text-[14px] font-semibold text-ink">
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
          <div className="flex flex-wrap items-center gap-2 rounded-[14px] bg-surface-muted/70 px-3.5 py-2.5">
            <span className="text-[14px] font-semibold text-ink">
              {revokeTarget.name}
            </span>
            <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[12px] text-ink-secondary">
              {revokeTarget.prefix}••••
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
