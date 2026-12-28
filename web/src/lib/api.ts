import type {
  AdminOverviewData,
  BackupImportResult,
  BootstrapData,
  CategoryItem,
  DishItem,
  DutiesData,
  DutyKind,
  FlavorDimKey,
  HealthResponse,
  MealDetail,
  MealKind,
  MealListItem,
  MealScheduleItem,
  MealsListResponse,
  MealStatus,
  MealType,
  MenuData,
  MenuFeatureItem,
  MyTokensResponse,
  OutCategory,
  PrepData,
  PrepItemEntry,
  ReviewMode,
  ScheduleRunResult,
  ScopedApiTokenItem,
  StatsData,
  StorageSettingsData,
  StorageTestResult,
  TokenPreset,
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

    uploadPhoto: (id: string, file: File, source: 'meal' | 'review' = 'meal') => {
      const fd = new FormData();
      fd.set('file', file);
      fd.set('source', source);
      return request<{ photo: MealDetail['photos'][number] }>(
        `/api/v1/meals/${encodeURIComponent(id)}/photos`,
        {
          method: 'POST',
          body: fd,
        },
      );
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
    get: (includeArchived = false) =>
      request<MenuData>(`/api/v1/menu${qs({ includeArchived: includeArchived ? '1' : undefined })}`),
  },

  dishes: {
    create: (input: {
      name: string;
      description?: string;
      tags?: string | string[];
      category?: string | null;
      subcategory?: string | null;
      pinned?: boolean;
      image?: File | null;
    }) => {
      const fd = new FormData();
      fd.set('name', input.name);
      if (input.description !== undefined) fd.set('description', input.description);
      if (input.tags !== undefined) {
        fd.set('tags', Array.isArray(input.tags) ? input.tags.join(' ') : input.tags);
      }
      if (input.category) fd.set('category', input.category);
      if (input.subcategory) fd.set('subcategory', input.subcategory);
      if (input.pinned !== undefined) fd.set('pinned', input.pinned ? '1' : '0');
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
        image?: File | null;
        removeImage?: boolean;
      },
    ) => {
      const fd = new FormData();
      fd.set('name', input.name);
      if (input.description !== undefined) fd.set('description', input.description);
      if (input.tags !== undefined) {
        fd.set('tags', Array.isArray(input.tags) ? input.tags.join(' ') : input.tags);
      }
      fd.set('category', input.category ?? '');
      fd.set('subcategory', input.subcategory ?? '');
      if (input.pinned !== undefined) fd.set('pinned', input.pinned ? '1' : '0');
      if (input.image) fd.set('image', input.image);
      if (input.removeImage) fd.set('removeImage', '1');
      return request<{ dish: DishItem }>(`/api/v1/dishes/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: fd,
      });
    },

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
