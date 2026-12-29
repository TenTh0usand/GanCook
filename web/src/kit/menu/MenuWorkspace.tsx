import { forwardRef, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, LayoutGroup, m, useIsPresent } from 'motion/react';
import { useKitLocale, useKitMotion } from '../shared';
import { Icon } from './Icon';
import { ReceiptContext, SectionNav, SectionTransition } from './SectionNav';
import './menu.css';

const labels = {
  all: { zh: '全部', en: 'All' },
  wish: { zh: '愿望单', en: 'Wishlist' },
  learning: { zh: '学习中', en: 'Learning' },
  learned: { zh: '已学会', en: 'Learned' },
};
const stages = ['wish', 'learning', 'learned'] as const;
export type ReadyStage = typeof stages[number];

export interface ReadyDish {
  id: string;
  name: string;
  stage: ReadyStage;
  category?: string;
  tags?: readonly string[];
  imageUrl?: string | null;
  artwork?: ReactNode;
  canEdit?: boolean;
}

export interface MenuControls {
  query: string;
  filter: ReadyStage | 'all';
  view: 'gallery' | 'list';
}

export interface MenuWorkspaceProps {
  value: string;
  onChange: (value: string) => void;
  official: ReactNode;
  items: readonly ReadyDish[];
  controls: MenuControls;
  onControlsChange: (next: MenuControls) => void;
  isAdmin: boolean;
  onPromote?: (id: string) => Promise<void>;
  onStageChange?: (id: string, stage: ReadyStage) => void | Promise<void>;
  onOpen?: (id: string, source: HTMLButtonElement) => void;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  renderLayout?: (parts: { sidebar: ReactNode; inline: ReactNode; content: ReactNode }) => ReactNode;
}

function Toolbar({ items, controls, onControlsChange }: Pick<MenuWorkspaceProps, 'items' | 'controls' | 'onControlsChange'>) {
  const locale = useKitLocale();
  const reduce = useKitMotion();
  const uid = useId();
  const input = useRef<HTMLInputElement>(null);
  const hint = locale === 'zh' ? '搜索菜名、标签或分类' : 'Search dishes, tags or categories';
  const changeQuery = (query: string) => onControlsChange({ ...controls, query });
  return (
    <LayoutGroup id={uid}>
      <div className="gcm-tools flex items-center gap-3">
        <label className="gcm-search flex min-w-0 flex-1 items-center">
          <Icon name="search" size={20} />
          <input ref={input} className="min-w-0 flex-1" type="search" value={controls.query}
            placeholder={hint} aria-label={hint} onChange={event => changeQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Escape' && !event.nativeEvent.isComposing) changeQuery('');
            }} />
        </label>
        {controls.query && (
          <button type="button" className="gcm-clear" aria-label={locale === 'zh' ? '清除搜索' : 'Clear search'}
            onClick={() => { changeQuery(''); input.current?.focus(); }}>
            <span className="gcm-press"><Icon name="close" /></span>
          </button>
        )}
        <div className="gcm-view flex shrink-0" role="group" aria-label={locale === 'zh' ? '视图' : 'View'}>
          {(['gallery', 'list'] as const).map(view => (
            <button key={view} type="button" className="relative" aria-pressed={controls.view === view}
              aria-label={view === 'gallery' ? (locale === 'zh' ? '画廊' : 'Gallery') : (locale === 'zh' ? '列表' : 'List')}
              onClick={() => onControlsChange({ ...controls, view })}>
              {controls.view === view && (
                <m.span className="gcm-slider" layoutId={reduce ? undefined : 'view'}
                  transition={{ duration: reduce ? 0 : 0.19 }} />
              )}
              <span className="gcm-press relative"><Icon name={view} size={20} /></span>
            </button>
          ))}
        </div>
      </div>
      <div className="gcm-filters flex flex-wrap" role="group" aria-label={locale === 'zh' ? '学习进度' : 'Progress'}>
        {(['all', ...stages] as const).map(filter => (
          <button key={filter} type="button" className="relative" aria-pressed={controls.filter === filter}
            onClick={() => onControlsChange({ ...controls, filter })}>
            {filter === controls.filter && (
              <m.span className="gcm-slider" layoutId={reduce ? undefined : 'filter'}
                transition={{ duration: reduce ? 0 : 0.19 }} />
            )}
            <span className="gcm-press relative">
              {labels[filter][locale]}
              <em>{filter === 'all' ? items.length : items.filter(item => item.stage === filter).length}</em>
            </span>
          </button>
        ))}
      </div>
    </LayoutGroup>
  );
}

function DishArt({ dish }: { dish: ReadyDish }) {
  const [failed, setFailed] = useState<string>();
  const src = dish.imageUrl;
  return (
    <span aria-hidden="true" className="gcm-art">
      {src && failed !== src
        ? <img src={src} loading="lazy" alt="" onError={() => setFailed(src)} />
        : dish.artwork ?? <Icon name="dish" size={30} />}
    </span>
  );
}

type Action = 'stage' | 'promote';
interface TileProps {
  dish: ReadyDish;
  busy?: Action;
  onOpen?: MenuWorkspaceProps['onOpen'];
  update?: (stage: ReadyStage) => void;
  promote?: () => void;
}

const Tile = forwardRef<HTMLLIElement, TileProps>(function Tile({ dish, busy, onOpen, update, promote }, ref) {
  const present = useIsPresent();
  const reduce = useKitMotion();
  const locale = useKitLocale();
  const zh = locale === 'zh';
  const caption = (
    <>
      <DishArt dish={dish} />
      <span className="gcm-caption">
        <strong>{dish.name}</strong>
        {dish.category && <span>{dish.category}</span>}
      </span>
    </>
  );
  const action = busy === 'promote' ? (zh ? '纳入中' : 'Adding…') : (zh ? '纳入正式' : 'Add to main');
  return (
    <m.li ref={ref} className="gcm-tile" inert={!present} aria-hidden={!present} aria-busy={!!busy}
      layout={!reduce && present ? 'position' : false}
      initial={reduce ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }} transition={{ duration: reduce ? 0 : 0.15, layout: { duration: reduce ? 0 : 0.22 } }}>
      {onOpen
        ? <button className="gcm-dish" type="button" onClick={event => onOpen(dish.id, event.currentTarget)}>{caption}</button>
        : <div className="gcm-dish">{caption}</div>}
      <span className="gcm-stage" data-stage={dish.stage}>
        <span className="gcm-badge">
          {busy === 'stage' ? <Icon name="pending" size={14} /> : dish.stage === 'learned' && <Icon name="check" size={14} />}
          {labels[dish.stage][locale]}
          {update && <Icon name="down" size={14} />}
        </span>
        {update && (
          <select value={dish.stage} disabled={!!busy || !present}
            aria-label={dish.name + (zh ? ' · 学习进度' : ' · Learning progress')}
            onChange={event => update(event.target.value as ReadyStage)}>
            {stages.map(stage => <option key={stage} value={stage}>{labels[stage][locale]}</option>)}
          </select>
        )}
      </span>
      {promote && (
        <button type="button" className="gcm-promote" aria-disabled={!!busy}
          aria-label={action + ' · ' + dish.name} onClick={() => { if (present && !busy) promote(); }}>
          <span className="gcm-press">{action}<Icon name={busy === 'promote' ? 'pending' : 'arrow'} size={16} /></span>
        </button>
      )}
    </m.li>
  );
});

type Notice = { kind: 'promoted' | 'failed'; name: string; serial: number };

export function MenuWorkspace(props: MenuWorkspaceProps) {
  const { value, onChange, items, controls, isAdmin, onPromote, onStageChange, loading, error, onRetry } = props;
  const zh = useKitLocale() === 'zh';
  const reduce = useKitMotion();
  const group = useId();
  const [notice, setNotice] = useState<Notice | null>(null);
  const serial = useRef(0);
  const locks = useRef(new Map<string, Action | 'done'>());
  const [operations, setOperations] = useState(() => new Map(locks.current));
  const feedback = useRef<HTMLDivElement>(null);

  // Keep successful IDs locked until the owner reconciles its controlled collection.
  useLayoutEffect(() => {
    const ids = new Set(items.map(item => item.id));
    let changed = false;
    for (const [id, state] of locks.current) {
      if (state === 'done' && !ids.has(id)) {
        locks.current.delete(id);
        changed = true;
      }
    }
    if (changed) setOperations(new Map(locks.current));
  }, [items, operations]);

  async function submit(dish: ReadyDish, stage?: ReadyStage) {
    const { id, name } = dish;
    if (locks.current.has(id) || loading || error) return;
    const save = stage
      ? onStageChange && dish.stage !== stage && (() => onStageChange(id, stage))
      : isAdmin && onPromote && (() => onPromote(id));
    if (!save) return;
    setNotice(previous => previous?.kind === 'failed' ? null : previous);
    const source = document.activeElement;
    locks.current.set(id, stage ? 'stage' : 'promote');
    setOperations(new Map(locks.current));
    try {
      await save();
      if (!stage) {
        locks.current.set(id, 'done');
        setNotice({ kind: 'promoted', name, serial: ++serial.current });
        if (source && (document.activeElement === source || document.activeElement === document.body)) {
          feedback.current?.focus({ preventScroll: true });
        }
      }
    } catch {
      setNotice({ kind: 'failed', name, serial: ++serial.current });
    } finally {
      if (locks.current.get(id) !== 'done') locks.current.delete(id);
      setOperations(new Map(locks.current));
    }
  }

  const query = controls.query.trim().toLowerCase();
  const matches = items.filter(item => operations.get(item.id) !== 'done' &&
    [item.name, item.category, ...(item.tags ?? [])].some(text => text?.toLowerCase().includes(query)));
  const visible = matches.filter(item => controls.filter === 'all' || item.stage === controls.filter);
  const nav = { section: 'menu' as const, value, onChange };
  const inline = <SectionNav {...nav} />;
  const sidebar = <SectionNav {...nav} variant="sidebar" />;
  const success = notice?.kind === 'promoted';
  const content = (
    <div className="gcm-work min-w-0" data-reduce={reduce}>
      <SectionTransition value={value}>
        {value === 'official' ? props.official : (
          <div className="gcm-ready">
            {loading ? <p role="status">{zh ? '正在加载预备菜单…' : 'Loading practice menu…'}</p>
              : error ? (
                <div role="alert">
                  <p>{error}</p>
                  {onRetry && <button type="button" onClick={onRetry}><span className="gcm-press">{zh ? '重试' : 'Retry'}</span></button>}
                </div>
              ) : (
                <>
                  <Toolbar items={matches} controls={controls} onControlsChange={props.onControlsChange} />
                  <LayoutGroup id={group}>
                    <ul className="gcm-items" data-view={controls.view}>
                      <AnimatePresence initial={false} mode="popLayout">
                        {visible.map(item => {
                          const busy = operations.get(item.id);
                          const allowStageEdit = Boolean(onStageChange) && item.canEdit !== false;
                          return (
                            <Tile key={item.id} dish={item} busy={busy === 'done' ? undefined : busy} onOpen={props.onOpen}
                              update={allowStageEdit ? stage => void submit(item, stage) : undefined}
                              promote={isAdmin && onPromote ? () => void submit(item) : undefined} />
                          );
                        })}
                      </AnimatePresence>
                    </ul>
                  </LayoutGroup>
                  {!visible.length && (
                    <div className="gcm-empty" role="status">
                      <Icon name="dish" size={32} />
                      <p>{query || controls.filter !== 'all'
                        ? (zh ? '没有符合条件的菜。' : 'No matching dishes.')
                        : (zh ? '预备菜单还是空的。' : 'The practice menu is empty.')}</p>
                      {(query || controls.filter !== 'all') && (
                        <button type="button" onClick={() => props.onControlsChange({ ...controls, query: '', filter: 'all' })}>
                          <span className="gcm-press">{zh ? '清除筛选' : 'Clear filters'}</span>
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}
          </div>
        )}
      </SectionTransition>
      <div className="gcm-notice" ref={feedback} tabIndex={-1} role="status" aria-atomic="true">
        {notice && (
          <div key={notice.serial} className="flex items-center gap-2" data-success={success}>
            {success && <Icon name="check" />}
            <span className="min-w-0 flex-1">
              {notice.name}{success ? (zh ? ' 已纳入正式菜单' : ' added to the main menu')
                : (zh ? ' 保存失败，请重试' : ' could not be saved. Try again.')}
            </span>
            {success && value === 'ready' && (
              <button type="button" onClick={() => onChange('official')}>
                <span className="gcm-press">{zh ? '查看' : 'View'}<Icon name="arrow" size={16} /></span>
              </button>
            )}
            <button type="button" aria-label={zh ? '关闭提示' : 'Dismiss'} onClick={() => setNotice(null)}>
              <span className="gcm-press"><Icon name="close" /></span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
  return (
    <ReceiptContext.Provider value={success ? notice.serial : 0}>
      {props.renderLayout ? props.renderLayout({ inline, sidebar, content }) : <>{inline}{content}</>}
    </ReceiptContext.Provider>
  );
}
