import type {
  AdminOverviewData,
  BackupImportResult,
  BootstrapData,
  CategoryItem,
  CreateFridgeItemInput,
  DishItem,
  DishPhotoItem,
  DrinkItem,
  DrinkOrderItem,
  DrinkOrderStatus,
  DrinkOrdersResponse,
  DrinksListResponse,
  DutiesData,
  DutyKind,
  FlavorDimKey,
  FridgeCategory,
  FridgeItem,
  FridgeListResponse,
  FridgeStatus,
  FridgeSummary,
  FridgeZone,
  HealthResponse,
  JournalDetailResponse,
  JournalNoteGroup,
  JournalNoteQuick,
  JournalNoteType,
  JournalSection,
  ListJournalsResponse,
  MealDetail,
  MealKind,
  MealListItem,
  MealScheduleItem,
  MealsListResponse,
  MealStatus,
  MealType,
  MediaAsset,
  MenuData,
  MenuFeatureItem,
  MenuStage,
  MyTokensResponse,
  OutCategory,
  PrepData,
  PrepItemEntry,
  PrepKind,
  ReviewMode,
  ScheduleRunResult,
  ScopedApiTokenItem,
  StatsData,
  StorageSettingsData,
  StorageTestResult,
  TokenPreset,
  UpdateFridgeItemInput,
  UserSummary,
} from './types';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const isFormData = typeof FormData !== 'undefined' && init.body instanceof FormData;
  if (!isFormData && init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res: Response;
  try {
    res = await fetch(path, {
      credentials: 'same-origin',
      ...init,
      headers,
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Network error');
  }

  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');

  if (!res.ok) {
    if (isJson) {
      try {
        const body = await res.json();
        const errObj = body?.error;
        if (errObj && typeof errObj === 'object') {
          throw new ApiError(
            res.status,
            String(errObj.code || `HTTP_${res.status}`),
            String(errObj.message || res.statusText || 'Request failed'),
          );
        }
        if (typeof body?.error === 'string') {
          throw new ApiError(res.status, `HTTP_${res.status}`, body.error);
        }
      } catch (err) {
        if (err instanceof ApiError) throw err;
      }
    }
    throw new ApiError(res.status, `HTTP_${res.status}`, res.statusText || 'Request failed');
  }

  if (res.status === 204) {
    return undefined as T;
  }
  if (isJson) {
    return (await res.json()) as T;
  }
  return (await res.text()) as unknown as T;
}

function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      sp.set(k, String(v));
    }
  }
  const str = sp.toString();
  return str ? `?${str}` : '';
}

export const api = {
  health: () => request<HealthResponse>('/api/v1/health'),

  bootstrap: () => request<BootstrapData>('/api/v1/bootstrap'),

  auth: {
    setup: (body: { familyName?: string; name: string; pin: string }) =>
      request<{ user: UserSummary }>('/api/v1/auth/setup', {
        method: 'POST',
        body: JSON.stringify(body),
      }),

    login: (body: { name: string; pin: string }) =>
      request<{ user: UserSummary }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify(body),
      }),

    register: (body: { name: string; pin: string; joinCode?: string }) =>
      request<{ user: UserSummary }>('/api/v1/auth/register', {
        method: 'POST',
        body: JSON.stringify(body),
      }),

    logout: () =>
      request<{ ok: boolean }>('/api/v1/auth/logout', {
        method: 'POST',
      }),

    changePassword: (body: { oldPin: string; newPin: string }) =>
      request<{ ok: boolean }>('/api/v1/auth/change-password', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  },

  me: {
    updateProfile: (input: { name: string; avatar?: File | null }) => {
      const fd = new FormData();
      fd.set('name', input.name);
      if (input.avatar) fd.set('avatar', input.avatar);
      return request<{ user: UserSummary }>('/api/v1/me', {
        method: 'PATCH',
        body: fd,
      });
    },

    tokens: () => request<MyTokensResponse>('/api/v1/me/tokens'),

    createToken: (body: {
      name: string;
      preset: TokenPreset;
      scopes?: string[];
      expiresInDays?: number | null;
    }) =>
      request<{ token: string; item: ScopedApiTokenItem }>('/api/v1/me/tokens', {
        method: 'POST',
        body: JSON.stringify(body),
      }),

    revokeToken: (id: string) =>
      request<{ ok: boolean }>(`/api/v1/me/tokens/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
  },

  meals: {
    list: (params?: {
      scope?: 'home' | 'all';
      kind?: 'all' | 'home' | 'out';
      q?: string;
      date?: string;
    }) => request<MealsListResponse>(`/api/v1/meals${qs(params ?? {})}`),

    create: (body: {
      mealType: MealType;
      date: string;
      diningTime: string;
      deadline: string;
      title?: string;
    }) =>
      request<{ id: string; meal: MealListItem }>('/api/v1/meals', {
        method: 'POST',
        body: JSON.stringify(body),
      }),

    detail: (id: string) => request<MealDetail>(`/api/v1/meals/${encodeURIComponent(id)}`),

    delete: (id: string) =>
      request<{ ok: boolean }>(`/api/v1/meals/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),

    setStatus: (id: string, status: MealStatus) =>
      request<{ status: MealStatus }>(`/api/v1/meals/${encodeURIComponent(id)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),

    setKind: (id: string, kind: MealKind) =>
      request<{ kind: MealKind }>(`/api/v1/meals/${encodeURIComponent(id)}/kind`, {
        method: 'PATCH',
        body: JSON.stringify({ kind }),
      }),

    saveOuting: (
      id: string,
      body: {
        venueName?: string;
        category?: OutCategory | '';
        total?: string | number;
        headcount?: string | number;
        paid?: string | number;
        companions?: string[];
      },
    ) =>
      request<{ ok: boolean }>(`/api/v1/meals/${encodeURIComponent(id)}/outing`, {
        method: 'PUT',
        body: JSON.stringify(body),
      }),

    toggleCook: (id: string) =>
      request<{ isCook: boolean }>(`/api/v1/meals/${encodeURIComponent(id)}/cook-toggle`, {
        method: 'POST',
      }),

    toggleOrder: (id: string, dishId: string) =>
      request<{ ordered: boolean; dishId: string }>(
        `/api/v1/meals/${encodeURIComponent(id)}/orders/toggle`,
        {
          method: 'POST',
          body: JSON.stringify({ dishId }),
        },
      ),

    uploadPhoto: (
      id: string,
      fileOrInput:
        | File
        | { mediaAssetId: string; source?: 'meal' | 'review' }
        | {
            file: File;
            video?: File | null;
            source?: 'meal' | 'review';
            durationMs?: number;
          },
      source: 'meal' | 'review' = 'meal',
    ) => {
      const path = `/api/v1/meals/${encodeURIComponent(id)}/photos`;
      if (fileOrInput instanceof File) {
        const fd = new FormData();
        fd.set('file', fileOrInput);
        fd.set('source', source);
        return request<{ photo: MealDetail['photos'][number] }>(path, {
          method: 'POST',
          body: fd,
        });
      }
      if ('mediaAssetId' in fileOrInput) {
        return request<{ photo: MealDetail['photos'][number] }>(path, {
          method: 'POST',
          body: JSON.stringify({
            mediaAssetId: fileOrInput.mediaAssetId,
            source: fileOrInput.source ?? 'meal',
          }),
        });
      }
      const fd = new FormData();
      fd.set('file', fileOrInput.file);
      fd.set('source', fileOrInput.source ?? 'meal');
      if (fileOrInput.video) fd.set('video', fileOrInput.video);
      if (fileOrInput.durationMs !== undefined) {
        fd.set('durationMs', String(fileOrInput.durationMs));
      }
      return request<{ photo: MealDetail['photos'][number] }>(path, {
        method: 'POST',
        body: fd,
      });
    },

    votePhoto: (id: string, photoId: string) =>
      request<{ myVotePhotoId: string | null; coverPhotoId: string | null }>(
        `/api/v1/meals/${encodeURIComponent(id)}/photo-vote`,
        {
          method: 'POST',
          body: JSON.stringify({ photoId }),
        },
      ),

    submitReview: (
      id: string,
      body: {
        mode?: ReviewMode;
        scoreX10?: number;
        dims?: Partial<Record<FlavorDimKey, number>>;
        comment?: string;
      },
    ) =>
      request<{ ok: boolean }>(`/api/v1/meals/${encodeURIComponent(id)}/review`, {
        method: 'PUT',
        body: JSON.stringify(body),
      }),
  },

  photos: {
    delete: (id: string) =>
      request<{ ok: boolean }>(`/api/v1/photos/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
  },

  menu: {
    get: (
      options:
        | boolean
        | {
            includeArchived?: boolean;
            stage?: MenuStage | 'all';
            prepKind?: PrepKind;
          } = false,
    ) => {
      const normalized =
        typeof options === 'boolean' ? { includeArchived: options } : options;
      return request<MenuData>(
        `/api/v1/menu${qs({
          includeArchived: normalized.includeArchived ? '1' : undefined,
          stage: normalized.stage,
          prepKind: normalized.prepKind,
        })}`,
      );
    },
  },

  dishes: {
    create: (input: {
      name: string;
      description?: string;
      tags?: string | string[];
      category?: string | null;
      subcategory?: string | null;
      pinned?: boolean;
      menuStage?: MenuStage;
      prepKind?: PrepKind | null;
      recipeMd?: string | null;
      sourceUrl?: string | null;
      svgImage?: string | null;
      image?: File | null;
    }) => {
      if (input.svgImage && !input.image) {
        return request<{ dish: DishItem }>('/api/v1/dishes', {
          method: 'POST',
          body: JSON.stringify({
            name: input.name,
            description: input.description,
            tags: Array.isArray(input.tags)
              ? input.tags
              : input.tags
                ? input.tags.split(/\s+/).filter(Boolean)
                : undefined,
            category: input.category ?? undefined,
            subcategory: input.subcategory ?? undefined,
            pinned: input.pinned,
            menuStage: input.menuStage,
            prepKind: input.prepKind ?? undefined,
            recipeMd: input.recipeMd ?? undefined,
            sourceUrl: input.sourceUrl ?? undefined,
            svgImage: input.svgImage,
          }),
        });
      }
      const fd = new FormData();
      fd.set('name', input.name);
      if (input.description !== undefined) fd.set('description', input.description);
      if (input.tags !== undefined) {
        fd.set('tags', Array.isArray(input.tags) ? input.tags.join(' ') : input.tags);
      }
      if (input.category) fd.set('category', input.category);
      if (input.subcategory) fd.set('subcategory', input.subcategory);
      if (input.pinned !== undefined) fd.set('pinned', input.pinned ? '1' : '0');
      if (input.menuStage) fd.set('menuStage', input.menuStage);
      if (input.prepKind) fd.set('prepKind', input.prepKind);
      if (input.recipeMd !== undefined && input.recipeMd !== null) {
        fd.set('recipeMd', input.recipeMd);
      }
      if (input.sourceUrl !== undefined && input.sourceUrl !== null) {
        fd.set('sourceUrl', input.sourceUrl);
      }
      if (input.image) fd.set('image', input.image);
      return request<{ dish: DishItem }>('/api/v1/dishes', {
        method: 'POST',
        body: fd,
      });
    },

    batchCreate: (
      dishes: Array<{
        name: string;
        description?: string;
        tags?: string[];
        category?: string;
        subcategory?: string;
        pinned?: boolean;
        menuStage?: MenuStage;
        prepKind?: PrepKind;
        recipeMd?: string;
        sourceUrl?: string;
      }>,
    ) =>
      request<{ created: number; skipped: number; ids: string[] }>('/api/v1/dishes/batch', {
        method: 'POST',
        body: JSON.stringify({ dishes }),
      }),

    update: (
      id: string,
      input: {
        name: string;
        description?: string;
        tags?: string | string[];
        category?: string | null;
        subcategory?: string | null;
        pinned?: boolean;
        menuStage?: MenuStage;
        prepKind?: PrepKind | null;
        recipeMd?: string | null;
        sourceUrl?: string | null;
        svgImage?: string | null;
        image?: File | null;
        removeImage?: boolean;
      },
    ) => {
      if (input.svgImage && !input.image) {
        return request<{ dish: DishItem }>(`/api/v1/dishes/${encodeURIComponent(id)}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: input.name,
            description: input.description,
            tags: Array.isArray(input.tags)
              ? input.tags
              : input.tags
                ? input.tags.split(/\s+/).filter(Boolean)
                : undefined,
            category: input.category ?? '',
            subcategory: input.subcategory ?? '',
            pinned: input.pinned,
            menuStage: input.menuStage,
            prepKind: input.prepKind ?? '',
            recipeMd: input.recipeMd ?? '',
            sourceUrl: input.sourceUrl ?? '',
            svgImage: input.svgImage,
            removeImage: input.removeImage,
          }),
        });
      }
      const fd = new FormData();
      fd.set('name', input.name);
      if (input.description !== undefined) fd.set('description', input.description);
      if (input.tags !== undefined) {
        fd.set('tags', Array.isArray(input.tags) ? input.tags.join(' ') : input.tags);
      }
      fd.set('category', input.category ?? '');
      fd.set('subcategory', input.subcategory ?? '');
      if (input.pinned !== undefined) fd.set('pinned', input.pinned ? '1' : '0');
      if (input.menuStage) fd.set('menuStage', input.menuStage);
      if (input.prepKind !== undefined) fd.set('prepKind', input.prepKind ?? '');
      if (input.recipeMd !== undefined) fd.set('recipeMd', input.recipeMd ?? '');
      if (input.sourceUrl !== undefined) fd.set('sourceUrl', input.sourceUrl ?? '');
      if (input.image) fd.set('image', input.image);
      if (input.removeImage) fd.set('removeImage', '1');
      return request<{ dish: DishItem }>(`/api/v1/dishes/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: fd,
      });
    },

    promote: (
      id: string,
      body?: { category?: string | null; subcategory?: string | null },
    ) =>
      request<{ dish: DishItem }>(`/api/v1/dishes/${encodeURIComponent(id)}/promote`, {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
      }),

    addPhoto: (
      dishId: string,
      input: {
        image?: File | null;
        svgImage?: string | null;
        mediaAssetId?: string | null;
        setCover?: boolean;
      },
    ) => {
      if (!input.image && (input.svgImage || input.mediaAssetId)) {
        return request<{ photo: DishPhotoItem; dish: DishItem }>(
          `/api/v1/dishes/${encodeURIComponent(dishId)}/photos`,
          {
            method: 'POST',
            body: JSON.stringify({
              svgImage: input.svgImage ?? undefined,
              mediaAssetId: input.mediaAssetId ?? undefined,
              setCover: input.setCover,
            }),
          },
        );
      }
      const fd = new FormData();
      if (input.image) fd.set('image', input.image);
      if (input.mediaAssetId) fd.set('mediaAssetId', input.mediaAssetId);
      if (input.setCover) fd.set('setCover', '1');
      return request<{ photo: DishPhotoItem; dish: DishItem }>(
        `/api/v1/dishes/${encodeURIComponent(dishId)}/photos`,
        {
          method: 'POST',
          body: fd,
        },
      );
    },

    setPhotoCover: (dishId: string, photoId: string) =>
      request<{ dish: DishItem }>(
        `/api/v1/dishes/${encodeURIComponent(dishId)}/photos/${encodeURIComponent(photoId)}/cover`,
        { method: 'PATCH' },
      ),

    deletePhoto: (dishId: string, photoId: string) =>
      request<{ ok: boolean; dish: DishItem }>(
        `/api/v1/dishes/${encodeURIComponent(dishId)}/photos/${encodeURIComponent(photoId)}`,
        { method: 'DELETE' },
      ),

    setStatus: (id: string, status: 'active' | 'archived') =>
      request<{ ok: boolean }>(`/api/v1/dishes/${encodeURIComponent(id)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),

    delete: (id: string) =>
      request<{ ok: boolean }>(`/api/v1/dishes/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),

    logCooked: (id: string, date?: string) =>
      request<{ id: string; date: string }>(
        `/api/v1/dishes/${encodeURIComponent(id)}/cook-logs`,
        {
          method: 'POST',
          body: JSON.stringify(date ? { date } : {}),
        },
      ),

    deleteCookLog: (logId: string) =>
      request<{ ok: boolean }>(`/api/v1/cook-logs/${encodeURIComponent(logId)}`, {
        method: 'DELETE',
      }),
  },

  media: {
    upload: (input: {
      image: File;
      video?: File | null;
      durationMs?: number;
    }) => {
      const fd = new FormData();
      fd.set('image', input.image);
      if (input.video) fd.set('video', input.video);
      if (input.durationMs !== undefined) fd.set('durationMs', String(input.durationMs));
      return request<{ media: MediaAsset }>('/api/v1/media', {
        method: 'POST',
        body: fd,
      });
    },

    get: (id: string) =>
      request<{ media: MediaAsset }>(`/api/v1/media/${encodeURIComponent(id)}`),

    delete: (id: string) =>
      request<{ ok: boolean }>(`/api/v1/media/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
  },

  drinks: {
    list: (params?: { includeArchived?: boolean; category?: string; q?: string }) =>
      request<DrinksListResponse>(
        `/api/v1/drinks${qs({
          includeArchived: params?.includeArchived ? '1' : undefined,
          category: params?.category,
          q: params?.q,
        })}`,
      ),

    create: (input: {
      name: string;
      description?: string;
      recipeMd?: string;
      tags?: string | string[];
      category?: string | null;
      subcategory?: string | null;
      tempOptions?: string[];
      sugarOptions?: string[];
      defaultTemp?: string | null;
      defaultSugar?: string | null;
      pinned?: boolean;
      svgImage?: string | null;
      image?: File | null;
    }) => {
      if (input.svgImage && !input.image) {
        return request<{ drink: DrinkItem }>('/api/v1/drinks', {
          method: 'POST',
          body: JSON.stringify({
            name: input.name,
            description: input.description,
            recipeMd: input.recipeMd,
            tags: Array.isArray(input.tags)
              ? input.tags
              : input.tags
                ? input.tags.split(/\s+/).filter(Boolean)
                : undefined,
            category: input.category ?? undefined,
            subcategory: input.subcategory ?? undefined,
            tempOptions: input.tempOptions,
            sugarOptions: input.sugarOptions,
            defaultTemp: input.defaultTemp ?? undefined,
            defaultSugar: input.defaultSugar ?? undefined,
            pinned: input.pinned,
            svgImage: input.svgImage,
          }),
        });
      }
      const fd = new FormData();
      fd.set('name', input.name);
      if (input.description !== undefined) fd.set('description', input.description);
      if (input.recipeMd !== undefined) fd.set('recipeMd', input.recipeMd);
      if (input.tags !== undefined) {
        fd.set('tags', Array.isArray(input.tags) ? input.tags.join(' ') : input.tags);
      }
      if (input.category) fd.set('category', input.category);
      if (input.subcategory) fd.set('subcategory', input.subcategory);
      if (input.tempOptions) fd.set('tempOptions', JSON.stringify(input.tempOptions));
      if (input.sugarOptions) fd.set('sugarOptions', JSON.stringify(input.sugarOptions));
      if (input.defaultTemp) fd.set('defaultTemp', input.defaultTemp);
      if (input.defaultSugar) fd.set('defaultSugar', input.defaultSugar);
      if (input.pinned !== undefined) fd.set('pinned', input.pinned ? '1' : '0');
      if (input.image) fd.set('image', input.image);
      return request<{ drink: DrinkItem }>('/api/v1/drinks', {
        method: 'POST',
        body: fd,
      });
    },

    update: (
      id: string,
      input: {
        name: string;
        description?: string;
        recipeMd?: string;
        tags?: string | string[];
        category?: string | null;
        subcategory?: string | null;
        tempOptions?: string[];
        sugarOptions?: string[];
        defaultTemp?: string | null;
        defaultSugar?: string | null;
        pinned?: boolean;
        svgImage?: string | null;
        image?: File | null;
        removeImage?: boolean;
      },
    ) => {
      if (input.svgImage && !input.image) {
        return request<{ drink: DrinkItem }>(`/api/v1/drinks/${encodeURIComponent(id)}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: input.name,
            description: input.description,
            recipeMd: input.recipeMd,
            tags: Array.isArray(input.tags)
              ? input.tags
              : input.tags
                ? input.tags.split(/\s+/).filter(Boolean)
                : undefined,
            category: input.category ?? '',
            subcategory: input.subcategory ?? '',
            tempOptions: input.tempOptions,
            sugarOptions: input.sugarOptions,
            defaultTemp: input.defaultTemp ?? '',
            defaultSugar: input.defaultSugar ?? '',
            pinned: input.pinned,
            svgImage: input.svgImage,
            removeImage: input.removeImage,
          }),
        });
      }
      const fd = new FormData();
      fd.set('name', input.name);
      if (input.description !== undefined) fd.set('description', input.description);
      if (input.recipeMd !== undefined) fd.set('recipeMd', input.recipeMd);
      if (input.tags !== undefined) {
        fd.set('tags', Array.isArray(input.tags) ? input.tags.join(' ') : input.tags);
      }
      fd.set('category', input.category ?? '');
      fd.set('subcategory', input.subcategory ?? '');
      if (input.tempOptions) fd.set('tempOptions', JSON.stringify(input.tempOptions));
      if (input.sugarOptions) fd.set('sugarOptions', JSON.stringify(input.sugarOptions));
      if (input.defaultTemp !== undefined) fd.set('defaultTemp', input.defaultTemp ?? '');
      if (input.defaultSugar !== undefined) fd.set('defaultSugar', input.defaultSugar ?? '');
      if (input.pinned !== undefined) fd.set('pinned', input.pinned ? '1' : '0');
      if (input.image) fd.set('image', input.image);
      if (input.removeImage) fd.set('removeImage', '1');
      return request<{ drink: DrinkItem }>(`/api/v1/drinks/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: fd,
      });
    },

    setStatus: (id: string, status: 'active' | 'archived') =>
      request<{ ok: boolean }>(`/api/v1/drinks/${encodeURIComponent(id)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),

    delete: (id: string) =>
      request<{ ok: boolean }>(`/api/v1/drinks/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
  },

  drinkOrders: {
    list: (params?: {
      date?: string;
      mealId?: string;
      status?: DrinkOrderStatus;
      limit?: number;
    }) => request<DrinkOrdersResponse>(`/api/v1/drink-orders${qs(params ?? {})}`),

    create: (body: {
      drinkId: string;
      mealId?: string | null;
      date?: string;
      temp?: string;
      sugar?: string;
      note?: string;
    }) =>
      request<{ order: DrinkOrderItem }>('/api/v1/drink-orders', {
        method: 'POST',
        body: JSON.stringify(body),
      }),

    update: (
      id: string,
      body: {
        drinkId?: string;
        temp?: string;
        sugar?: string;
        note?: string;
      },
    ) =>
      request<{ order: DrinkOrderItem }>(
        `/api/v1/drink-orders/${encodeURIComponent(id)}`,
        {
          method: 'PUT',
          body: JSON.stringify(body),
        },
      ),

    setStatus: (id: string, status: DrinkOrderStatus, makerId?: string | null) =>
      request<{ order: DrinkOrderItem }>(
        `/api/v1/drink-orders/${encodeURIComponent(id)}/status`,
        {
          method: 'PATCH',
          body: JSON.stringify({ status, makerId }),
        },
      ),

    delete: (id: string) =>
      request<{ ok: boolean }>(`/api/v1/drink-orders/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
  },

  journals: {
    list: (params?: {
      section?: JournalSection;
      noteType?: JournalNoteGroup;
      noteQuick?: JournalNoteQuick;
      city?: string;
      category?: string;
      venue?: string;
      tag?: string;
      dishId?: string;
      hasLive?: boolean;
      minScore?: number;
      from?: string;
      to?: string;
      q?: string;
      sort?: 'visited_desc' | 'score_desc' | 'updated_desc';
      offset?: number;
      limit?: number;
    }) =>
      request<ListJournalsResponse>(
        `/api/v1/journals${qs({
          ...(params ?? {}),
          hasLive:
            params?.hasLive !== undefined ? (params.hasLive ? '1' : '0') : undefined,
        })}`,
      ),

    detail: (id: string) =>
      request<JournalDetailResponse>(`/api/v1/journals/${encodeURIComponent(id)}`),

    create: (body: {
      section: JournalSection;
      noteType?: JournalNoteType | null;
      title: string;
      subtitle?: string | null;
      bodyMd: string;
      visitedAt?: string;
      venueName?: string | null;
      city?: string | null;
      district?: string | null;
      cuisineCategory?: string | null;
      tags?: string[];
      scoreX10?: number | null;
      costYuan?: number | string | null;
      costCents?: number | null;
      headcount?: number | null;
      mealId?: string | null;
      coverMediaId?: string | null;
      media?: Array<{ mediaId: string; caption?: string | null }>;
      dishIds?: string[];
      pinned?: boolean;
      status?: 'published' | 'draft';
    }) =>
      request<JournalDetailResponse>('/api/v1/journals', {
        method: 'POST',
        body: JSON.stringify(body),
      }),

    update: (
      id: string,
      body: {
        section?: JournalSection;
        noteType?: JournalNoteType | null;
        title?: string;
        subtitle?: string | null;
        bodyMd?: string;
        visitedAt?: string;
        venueName?: string | null;
        city?: string | null;
        district?: string | null;
        cuisineCategory?: string | null;
        tags?: string[];
        scoreX10?: number | null;
        costYuan?: number | string | null;
        costCents?: number | null;
        headcount?: number | null;
        mealId?: string | null;
        coverMediaId?: string | null;
        media?: Array<{ mediaId: string; caption?: string | null }>;
        dishIds?: string[];
        pinned?: boolean;
        status?: 'published' | 'draft';
      },
    ) =>
      request<JournalDetailResponse>(`/api/v1/journals/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(body),
      }),

    delete: (id: string) =>
      request<{ ok: boolean }>(`/api/v1/journals/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
  },

  prep: {
    get: (date?: string) => request<PrepData>(`/api/v1/prep${qs({ date })}`),

    create: (input: {
      date: string;
      slot: MealType;
      note?: string;
      items: PrepItemEntry[];
      image?: File | null;
    }) => {
      const fd = new FormData();
      fd.set('date', input.date);
      fd.set('slot', input.slot);
      if (input.note) fd.set('note', input.note);
      fd.set('items', JSON.stringify(input.items));
      if (input.image) fd.set('image', input.image);
      return request<{ id: string }>('/api/v1/prep', {
        method: 'POST',
        body: fd,
      });
    },

    update: (
      id: string,
      input: {
        date: string;
        slot: MealType;
        note?: string;
        items: PrepItemEntry[];
        image?: File | null;
        removeImage?: boolean;
      },
    ) => {
      const fd = new FormData();
      fd.set('date', input.date);
      fd.set('slot', input.slot);
      fd.set('note', input.note ?? '');
      fd.set('items', JSON.stringify(input.items));
      if (input.image) fd.set('image', input.image);
      if (input.removeImage) fd.set('removeImage', '1');
      return request<{ ok: boolean }>(`/api/v1/prep/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: fd,
      });
    },

    delete: (id: string) =>
      request<{ ok: boolean }>(`/api/v1/prep/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
  },

  fridge: {
    list: (params?: {
      status?: FridgeStatus | 'all';
      zone?: FridgeZone;
      category?: FridgeCategory;
      expiringSoon?: boolean;
      q?: string;
    }) =>
      request<FridgeListResponse>(
        `/api/v1/fridge/items${qs({
          status: params?.status,
          zone: params?.zone,
          category: params?.category,
          expiringSoon: params?.expiringSoon ? '1' : undefined,
          q: params?.q,
        })}`,
      ),

    create: (
      input: CreateFridgeItemInput,
      options?: { idempotencyKey?: string },
    ) => {
      const headers: Record<string, string> = {};
      if (options?.idempotencyKey) {
        headers['Idempotency-Key'] = options.idempotencyKey;
      }
      if (input.image) {
        return api.fridge.upload(input, options);
      }
      const { image: _unusedImage, ...payload } = input;
      return request<{ item: FridgeItem; items: FridgeItem[]; summary: FridgeSummary }>(
        '/api/v1/fridge/items',
        {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        },
      );
    },

    createBatch: (
      items: CreateFridgeItemInput[],
      options?: { idempotencyKey?: string },
    ) => {
      const headers: Record<string, string> = {};
      if (options?.idempotencyKey) {
        headers['Idempotency-Key'] = options.idempotencyKey;
      }
      const sanitized = items.map(({ image: _unusedImage, ...rest }) => rest);
      return request<{ item: FridgeItem; items: FridgeItem[]; summary: FridgeSummary }>(
        '/api/v1/fridge/items',
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ items: sanitized }),
        },
      );
    },

    upload: (
      input: Omit<CreateFridgeItemInput, 'image'> & {
        file?: File | null;
        image?: File | null;
      },
      options?: { idempotencyKey?: string },
    ) => {
      const fd = new FormData();
      fd.set('name', input.name);
      if (input.category) fd.set('category', input.category);
      if (input.zone) fd.set('zone', input.zone);
      if (input.quantity !== undefined) fd.set('quantity', input.quantity);
      if (input.status) fd.set('status', input.status);
      if (input.boughtAt) fd.set('boughtAt', input.boughtAt);
      if (input.expiresAt !== undefined && input.expiresAt !== null) {
        fd.set('expiresAt', input.expiresAt);
      }
      if (input.autoEstimateExpiry !== undefined) {
        fd.set('autoEstimateExpiry', input.autoEstimateExpiry ? '1' : '0');
      }
      if (input.note !== undefined && input.note !== null) fd.set('note', input.note);
      if (input.source) fd.set('source', input.source);
      if (input.sourcePrepDate) fd.set('sourcePrepDate', input.sourcePrepDate);
      if (input.sourceBatchId) fd.set('sourceBatchId', input.sourceBatchId);
      if (input.mediaAssetId) fd.set('mediaAssetId', input.mediaAssetId);
      if (input.stickerKey) fd.set('stickerKey', input.stickerKey);
      const file = input.file ?? input.image;
      if (file) fd.set('file', file);
      const headers: Record<string, string> = {};
      if (options?.idempotencyKey) {
        headers['Idempotency-Key'] = options.idempotencyKey;
      }
      return request<{ item: FridgeItem; items: FridgeItem[]; summary: FridgeSummary }>(
        '/api/v1/fridge/items',
        {
          method: 'POST',
          headers,
          body: fd,
        },
      );
    },

    update: (id: string, input: UpdateFridgeItemInput) => {
      const url = `/api/v1/fridge/items/${encodeURIComponent(id)}`;
      if (input.image) {
        const fd = new FormData();
        if (input.name !== undefined) fd.set('name', input.name);
        if (input.category !== undefined) fd.set('category', input.category);
        if (input.zone !== undefined) fd.set('zone', input.zone);
        if (input.quantity !== undefined) fd.set('quantity', input.quantity);
        if (input.boughtAt !== undefined) fd.set('boughtAt', input.boughtAt);
        if (input.expiresAt !== undefined) fd.set('expiresAt', input.expiresAt ?? '');
        if (input.clearExpiresAt !== undefined) {
          fd.set('clearExpiresAt', input.clearExpiresAt ? '1' : '0');
        }
        if (input.extendDays !== undefined) fd.set('extendDays', String(input.extendDays));
        if (input.note !== undefined) fd.set('note', input.note ?? '');
        if (input.status !== undefined) fd.set('status', input.status);
        if (input.mediaAssetId !== undefined && input.mediaAssetId !== null) {
          fd.set('mediaAssetId', input.mediaAssetId);
        }
        if (input.stickerKey !== undefined) fd.set('stickerKey', input.stickerKey ?? '');
        if (input.removeImage !== undefined) {
          fd.set('removeImage', input.removeImage ? '1' : '0');
        }
        fd.set('file', input.image);
        return request<{ item: FridgeItem; summary: FridgeSummary }>(url, {
          method: 'PATCH',
          body: fd,
        });
      }
      const { image: _unusedImage, ...payload } = input;
      return request<{ item: FridgeItem; summary: FridgeSummary }>(url, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
    },

    remove: (id: string) =>
      request<{ ok: boolean; summary: FridgeSummary }>(
        `/api/v1/fridge/items/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
        },
      ),
  },

  duties: {
    get: (date?: string) => request<DutiesData>(`/api/v1/duties${qs({ date })}`),

    toggle: (body: { date: string; slot: MealType; kind: DutyKind }) =>
      request<{ active: boolean }>('/api/v1/duties/toggle', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  },

  stats: {
    get: () => request<StatsData>('/api/v1/stats'),
  },

  admin: {
    overview: () => request<AdminOverviewData>('/api/v1/admin/overview'),

    saveSettings: (body: {
      familyName: string;
      registrationOpen: boolean;
      joinCode?: string;
      timezone?: string;
    }) =>
      request<{ ok: boolean }>('/api/v1/admin/settings', {
        method: 'PUT',
        body: JSON.stringify(body),
      }),

    createSchedule: (body?: Partial<Omit<MealScheduleItem, 'id'>>) =>
      request<{ id: string; schedule?: MealScheduleItem }>('/api/v1/admin/schedules', {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
      }),

    updateSchedule: (id: string, body: Partial<Omit<MealScheduleItem, 'id'>>) =>
      request<{ ok: boolean }>(`/api/v1/admin/schedules/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(body),
      }),

    deleteSchedule: (id: string) =>
      request<{ ok: boolean }>(`/api/v1/admin/schedules/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),

    runSchedules: () =>
      request<ScheduleRunResult>('/api/v1/admin/schedules/run', {
        method: 'POST',
      }),

    setMemberAdmin: (id: string, isAdmin: boolean) =>
      request<{ ok: boolean }>(`/api/v1/admin/members/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ isAdmin }),
      }),

    removeMember: (id: string) =>
      request<{ ok: boolean }>(`/api/v1/admin/members/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),

    createCategory: (body: { name: string; parentId?: string | null; badge?: string | null }) =>
      request<{ id: string; category?: CategoryItem }>('/api/v1/admin/categories', {
        method: 'POST',
        body: JSON.stringify(body),
      }),

    updateCategory: (id: string, body: { name: string; badge?: string | null }) =>
      request<{ ok: boolean }>(`/api/v1/admin/categories/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(body),
      }),

    moveCategory: (id: string, dir: 'up' | 'down') =>
      request<{ ok: boolean }>(`/api/v1/admin/categories/${encodeURIComponent(id)}/move`, {
        method: 'POST',
        body: JSON.stringify({ dir }),
      }),

    deleteCategory: (id: string) =>
      request<{ ok: boolean }>(`/api/v1/admin/categories/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),

    createFeature: (input: {
      dishId: string;
      title?: string;
      startDate?: string;
      endDate?: string;
      poster?: File | null;
    }) => {
      const fd = new FormData();
      fd.set('dishId', input.dishId);
      if (input.title) fd.set('title', input.title);
      if (input.startDate) fd.set('startDate', input.startDate);
      if (input.endDate) fd.set('endDate', input.endDate);
      if (input.poster) fd.set('poster', input.poster);
      return request<{ id: string; feature?: MenuFeatureItem }>('/api/v1/admin/features', {
        method: 'POST',
        body: fd,
      });
    },

    updateFeature: (
      id: string,
      input: {
        dishId: string;
        title?: string;
        startDate?: string;
        endDate?: string;
        poster?: File | null;
        removePoster?: boolean;
      },
    ) => {
      const fd = new FormData();
      fd.set('dishId', input.dishId);
      fd.set('title', input.title ?? '');
      fd.set('startDate', input.startDate ?? '');
      fd.set('endDate', input.endDate ?? '');
      if (input.poster) fd.set('poster', input.poster);
      if (input.removePoster) fd.set('removePoster', '1');
      return request<{ ok: boolean }>(`/api/v1/admin/features/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: fd,
      });
    },

    moveFeature: (id: string, dir: 'up' | 'down') =>
      request<{ ok: boolean }>(`/api/v1/admin/features/${encodeURIComponent(id)}/move`, {
        method: 'POST',
        body: JSON.stringify({ dir }),
      }),

    deleteFeature: (id: string) =>
      request<{ ok: boolean }>(`/api/v1/admin/features/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),

    testStorage: (body: StorageSettingsData) =>
      request<StorageTestResult>('/api/v1/admin/storage/test', {
        method: 'POST',
        body: JSON.stringify(body),
      }),

    saveStorage: (body: StorageSettingsData) =>
      request<{ ok: boolean }>('/api/v1/admin/storage', {
        method: 'PUT',
        body: JSON.stringify(body),
      }),

    createToken: (body: {
      name: string;
      preset?: TokenPreset;
      scopes?: string[];
      expiresInDays?: number | null;
    }) =>
      request<{ token: string; item?: ScopedApiTokenItem }>('/api/v1/admin/tokens', {
        method: 'POST',
        body: JSON.stringify(body),
      }),

    revokeToken: (id: string) =>
      request<{ ok: boolean }>(`/api/v1/admin/tokens/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),

    exportUrl: (kind: 'full' | 'dishes') => `/api/v1/admin/export?kind=${kind}`,

    importBackup: (file: File) => {
      const fd = new FormData();
      fd.set('file', file);
      return request<BackupImportResult>('/api/v1/admin/import', {
        method: 'POST',
        body: fd,
      });
    },
  },
};
