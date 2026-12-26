import { AccountLedgerEntry, AccountLedgerParty, BankEntry, BankPendingBill, BusinessProfile, CompletedOrderParty, Contact, Customer, CreditDebitNote, CuttingCard, CuttingCostSource, ErpAccessLevel, ErpSession, ErpUserAccount, GreyDispatch, GreyPurchase, GreyPurchaseReturn, GreyReceiptSummary, GreyTakaDetailRow, JournalVoucher, LedgerEntryDetail, MillPendingDispatch, MillReceipt, MillReceiptTakaRow, Order, PurchaseBill, PurchaseBillExtraction, PurchaseBillParty, SalesInvoice, Supplier, SupplierLedgerEntry } from '../types';

import type {
  DesignStockRow,
  FlowDyeing,
  FlowDyeingRow,
  FlowJobReceipt,
  FlowJobReceiptRow,
  FlowJobWork,
  FlowJobWorkRow,
  FlowStitching,
  FlowStitchingRow,
  FlowStitchReceipt,
  FlowStitchReceiptRow,
  JobReceiptSource,
  FlowPhoto,
  FlowPurchase,
  FlowPurchaseRow,
  FlowReceipt,
  FlowReceiptRow,
  FlowPacking,
  FlowPackingRow,
  FlowPhotoReceipt,
  FlowPhotoReceiptRow,
  FlowPhotoSend,
  FlowPhotoSendRow,
  JobSource,
  PhotoSource,
  ReadyUnit,
  FlowGreyPurchase,
  FlowGreyPurchaseRow,
  FlowMillReceipt,
  FlowMillReceiptRow,
  FlowCutting,
  FlowCuttingRow
} from '../utils/stockFlowCost';
import { currentFlowKind } from '../utils/stockFlowCost';

const RAILWAY_API_URL = 'https://textilecatalogue-production.up.railway.app/api';
const VERCEL_API_URL = 'https://textilecatalogue.vercel.app/api';
const REQUEST_TIMEOUT_MS = 45000;

function isNativeShell(): boolean {
  if (typeof window === 'undefined') return false;
  const protocol = window.location.protocol;
  return protocol === 'capacitor:' || protocol === 'ionic:';
}

function resolveApiBaseUrl(): string {
  const configured = String(import.meta.env.VITE_API_URL || '').trim().replace(/\/$/, '');
  if (typeof window === 'undefined') return configured || RAILWAY_API_URL;

  const { hostname } = window.location;
  if (isNativeShell()) {
    // Play Store app: Vercel edge first (reliable on Indian mobile), Railway backup.
    return VERCEL_API_URL;
  }
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return configured || 'http://localhost:3001/api';
  }
  // Same-origin /api on Vercel avoids Safari CORS/preflight "Failed to fetch" on login.
  if (hostname.endsWith('.vercel.app') || hostname === 'textilecatalogue.vercel.app') {
    return '/api';
  }
  return configured || RAILWAY_API_URL;
}

function apiBaseCandidates(): string[] {
  const primary = resolveApiBaseUrl();
  const extras = isNativeShell() ? [VERCEL_API_URL, RAILWAY_API_URL] : [primary, RAILWAY_API_URL];
  return [...new Set([primary, ...extras].filter(Boolean))];
}

export const API_BASE_URL = resolveApiBaseUrl();

class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

function formatApiErrorPayload(error: any, status: number): string {
  if (typeof error?.error === 'string' && error.error.trim()) return error.error;
  if (typeof error?.message === 'string' && error.message.trim()) return error.message;
  if (Array.isArray(error?.errors) && error.errors.length > 0) {
    const first = error.errors[0];
    if (typeof first?.msg === 'string') return first.msg;
    if (typeof first?.message === 'string') return first.message;
  }
  if (status === 404 && (error?.error === 'Route not found' || error?.message === 'Route not found')) {
    return 'Backend API route missing. Redeploy the Railway backend service, wait 1–2 minutes, then refresh.';
  }
  return 'Request failed';
}

async function requestOnce<T>(
  endpoint: string,
  options: RequestInit = {},
  baseUrl: string = API_BASE_URL
): Promise<T> {
  const token = localStorage.getItem('auth_token');
  const method = String(options.method || 'GET').toUpperCase();
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined)
  };

  if (options.body != null || ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
  }

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const controller = options.signal ? null : new AbortController();
  const timer = controller
    ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    : null;
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${endpoint}`, {
      ...options,
      headers,
      signal: options.signal || controller?.signal,
    });
  } finally {
    if (timer) clearTimeout(timer);
  }

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: response.statusText }));
    if (response.status === 402 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('subscription-required', { detail: error }));
    }
    throw new ApiError(response.status, formatApiErrorPayload(error, response.status));
  }

  return response.json();
}

function isNetworkFailure(err: any): boolean {
  return (
    err instanceof TypeError
    || err?.name === 'AbortError'
    || /failed to fetch|networkerror|load failed|network request failed|the user aborted|aborted/i.test(
      String(err?.message || '')
    )
  );
}

function isRetryable(err: any): boolean {
  if (isNetworkFailure(err)) return true;
  return err instanceof ApiError && [408, 429, 502, 503, 504].includes(err.status);
}

async function request<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const bases = apiBaseCandidates();
  const rounds = endpoint.startsWith('/auth/') || endpoint === '/health' ? 5 : 3;
  let lastError: any;
  for (let round = 1; round <= rounds; round += 1) {
    for (const baseUrl of bases) {
      try {
        return await requestOnce<T>(endpoint, options, baseUrl);
      } catch (err: any) {
        lastError = err;
        if (!isRetryable(err)) {
          throw err;
        }
      }
    }
    if (round < rounds) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * 2 ** (round - 1), 8000)));
    }
  }

  if (isNetworkFailure(lastError)) {
    throw new ApiError(
      0,
      'Cannot reach ThreadX servers. Check internet, wait a moment, then try again.'
    );
  }
  throw lastError;
}

export interface AdminUserRow {
  id: string;
  name: string;
  firmName: string;
  email: string;
  designCount: number;
  designsThisMonth: number;
  catalogueCount: number;
  joinedOn: string | null;
  lastUploadOn: string | null;
  plan: string | null;
  access: string;
  endsOn: string | null;
  endsLabel: string;
}

export const adminApi = {
  users: (pin: string) => request<{
    generatedOn: string;
    summary: { accounts: number; designs: number; designsThisMonth: number; active: number; endingSoon: number };
    users: AdminUserRow[];
  }>('/admin/users', {
    method: 'POST',
    body: JSON.stringify({ pin })
  })
};

// Public app metadata (no auth)
export const appApi = {
  pingHealth: async () => {
    return request<{ status: string; timestamp?: string }>('/health');
  },
  getAndroidVersion: async () => {
    return request<{
      packageId: string;
      latestVersionCode: number;
      latestVersionName: string;
      playStoreUrl: string;
      message: string;
    }>('/app/android-version');
  },
};

// Auth API
export const authApi = {
  register: async (email: string, password: string, name?: string, firmName?: string) => {
    return request<{ user: any; token: string }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, name, firmName }),
    });
  },

  login: async (email: string, password: string) => {
    return request<{ user: any; token: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  getCurrentUser: async () => {
    return request<{ user: any }>('/auth/me');
  },

  requestOtp: async (email: string, purpose: 'login' | 'reset') => {
    return request<{ ok: boolean; message: string }>('/auth/otp/request', {
      method: 'POST',
      body: JSON.stringify({ email, purpose }),
    });
  },

  verifyOtp: async (email: string, purpose: 'login' | 'reset', otp: string) => {
    return request<{ user?: any; token?: string; resetToken?: string }>('/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ email, purpose, otp }),
    });
  },

  resetPassword: async (resetToken: string, password: string) => {
    return request<{ ok: boolean }>('/auth/password/reset', {
      method: 'POST',
      body: JSON.stringify({ resetToken, password }),
    });
  },
};

// Account API
export const usersApi = {
  deleteAccount: async () => {
    return request<{ ok: boolean }>('/users/me', {
      method: 'DELETE',
    });
  },
};

// Designs API
export const designsApi = {
  getAll: async (params?: {
    fabric?: string;
    catalogue?: string;
    minPrice?: number;
    maxPrice?: number;
    search?: string;
    sortBy?: string;
    page?: number;
    limit?: number;
  }) => {
    const queryParams = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null) {
          queryParams.append(key, String(value));
        }
      });
    }
    const query = queryParams.toString();
    return request<{ designs: any[]; pagination: any }>(`/designs${query ? `?${query}` : ''}`);
  },

  getById: async (id: string) => {
    return request<any>(`/designs/${id}`);
  },
  getPublicById: async (id: string) => {
    return request<any>(`/designs/public/${id}`);
  },

  create: async (design: {
    name: string;
    image: string;
    designCode?: string;
    color?: string;
    stockQuantity?: number;
    stockUnit?: 'pcs' | 'mtrs';
    pcsPerParcel?: number;
    moq?: number;
    basePrice: number;
    additionalPrices?: Array<{
      name: string;
      type: 'percentage' | 'fixed';
      value: number;
      calculatedPrice?: number;
    }>;
    fabric: string;
    description?: string;
    catalogueId?: string;
    aiModels?: string[];
    costingDetails?: any;
  }) => {
    return request<any>('/designs', {
      method: 'POST',
      body: JSON.stringify(design),
    });
  },

  update: async (id: string, design: Partial<{
    name?: string;
    image?: string;
    designCode?: string;
    color?: string;
    stockQuantity?: number;
    stockUnit?: 'pcs' | 'mtrs';
    pcsPerParcel?: number;
    moq?: number;
    basePrice?: number;
    additionalPrices?: Array<{
      name: string;
      type: 'percentage' | 'fixed';
      value: number;
      calculatedPrice?: number;
    }>;
    fabric?: string;
    description?: string;
    catalogueId?: string;
    aiModels?: string[];
    costingDetails?: any;
  }>) => {
    return request<any>(`/designs/${id}`, {
      method: 'PUT',
      body: JSON.stringify(design),
    });
  },

  delete: async (id: string) => {
    return request<{ message: string }>(`/designs/${id}`, {
      method: 'DELETE',
    });
  },

  getFabrics: async () => {
    return request<{ fabrics: string[] }>('/designs/meta/fabrics');
  },

  getCatalogues: async () => {
    return request<{ catalogues: any[] }>('/designs/meta/catalogues');
  },
};

// Catalogues API
export const cataloguesApi = {
  getAll: async () => {
    return request<{ catalogues: any[] }>('/catalogues');
  },

  create: async (name: string) => {
    return request<any>('/catalogues', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
  },

  getById: async (id: string) => {
    return request<any>(`/catalogues/${id}`);
  },

  update: async (id: string, name: string) => {
    return request<any>(`/catalogues/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ name }),
    });
  },

  delete: async (id: string) => {
    return request<{ message: string }>(`/catalogues/${id}`, {
      method: 'DELETE',
    });
  },
};

// Contacts API
export const contactsApi = {
  getAll: async () => {
    return request<Contact[]>('/contacts');
  },

  getByStatus: async (status: 'delivered' | 'undelivered' | 'unknown') => {
    return request<Contact[]>(`/contacts/status/${status}`);
  },

  create: async (contact: { name: string; phoneNumber: string; isSaved?: boolean }) => {
    return request<Contact>('/contacts', {
      method: 'POST',
      body: JSON.stringify(contact),
    });
  },

  update: async (id: string, contact: { 
    name?: string; 
    phoneNumber?: string; 
    isSaved?: boolean;
    deliveryStatus?: 'delivered' | 'undelivered' | 'unknown';
    lastShared?: number;
  }) => {
    return request<Contact>(`/contacts/${id}`, {
      method: 'PUT',
      body: JSON.stringify(contact),
    });
  },

  delete: async (id: string) => {
    return request<{ message: string }>(`/contacts/${id}`, {
      method: 'DELETE',
    });
  },

  updateDeliveryStatus: async (contacts: { id: string; deliveryStatus: 'delivered' | 'undelivered' | 'unknown' }[]) => {
    return request<{ message: string }>('/contacts/update-delivery-status', {
      method: 'POST',
      body: JSON.stringify({ contacts }),
    });
  },
};

// Customers API
export const customersApi = {
  getAll: async () => {
    return request<{ customers: Customer[] }>('/customers');
  },

  create: async (customer: Omit<Customer, 'id' | 'createdAt' | 'updatedAt'>) => {
    return request<{ customer: Customer }>('/customers', {
      method: 'POST',
      body: JSON.stringify(customer),
    });
  },
};

// Accounts Information Manager / parties
export const partiesApi = {
  getAccountTypes: async () => {
    return request<{ accountTypes: Array<Record<string, any>> }>('/parties/account-types');
  },
  list: async (params?: { role?: string; q?: string }) => {
    const query = new URLSearchParams();
    if (params?.role) query.set('role', params.role);
    if (params?.q) query.set('q', params.q);
    const suffix = query.toString() ? `?${query.toString()}` : '';
    return request<{ parties: import('../types').AccountParty[]; accountTypes: Array<Record<string, any>> }>(`/parties${suffix}`);
  },
  get: async (id: string, role: 'supplier' | 'customer' = 'supplier') => {
    return request<{ party: import('../types').AccountParty }>(`/parties/${id}?role=${role}`);
  },
  create: async (payload: Record<string, any>) => {
    return request<{ party: import('../types').AccountParty }>('/parties', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },
  update: async (id: string, payload: Record<string, any>) => {
    return request<{ party: import('../types').AccountParty }>(`/parties/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload)
    });
  }
};

// Share Links API
export const shareLinksApi = {
  create: async (data: {
    designId?: string;
    designIds?: string[];
    expiresAt?: string;
    selectedPriceType?: string;
    shareOptions?: import('../types').ShareOptions;
    securityMode?: 'normal' | 'device_locked';
  }) => {
    return request<any>('/share-links', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  createCollection: async (data?: {
    expiresAt?: string;
    selectedPriceType?: string;
    shareOptions?: import('../types').ShareOptions;
    securityMode?: 'normal' | 'device_locked';
  }) => {
    return request<any>('/share-links/collection', {
      method: 'POST',
      body: JSON.stringify(data || {}),
    });
  },

  getAll: async () => {
    return request<{ shareLinks: any[] }>('/share-links');
  },

  getByToken: async (token: string, deviceToken?: string) => {
    const query = deviceToken ? `?deviceToken=${encodeURIComponent(deviceToken)}` : '';
    return request<any>(`/share-links/${token}${query}`);
  },

  /** Record that someone opened the shared page (public, no auth). Call once per session. */
  recordOpen: async (token: string, sessionId?: string) => {
    return request<{ ok: boolean }>(`/share-links/${token}/open`, {
      method: 'POST',
      body: JSON.stringify({ sessionId: sessionId ?? null }),
    });
  },

  /** Record that a design was viewed on the share page (public, no auth). Call once per design per session. */
  recordDesignView: async (token: string, designId: string, sessionId?: string) => {
    return request<{ ok: boolean }>(`/share-links/${token}/view`, {
      method: 'POST',
      body: JSON.stringify({ designId, sessionId: sessionId ?? null }),
    });
  },

  /** Get analytics for the current user's share links (auth required). */
  getStats: async () => {
    return request<{
      totalOpens: number;
      mostViewedDesigns: { designId: string; viewCount: number; design: { id: string; name: string | null; image: string; fabric: string } | null }[];
      linksWithOpens: { id: string; token: string; openCount: number }[];
    }>('/share-links/stats');
  },

  disable: async (id: string) => {
    return request<{ message: string; shareLink: any }>(`/share-links/${id}/disable`, {
      method: 'PUT',
    });
  },

  enable: async (id: string) => {
    return request<{ message: string; shareLink: any }>(`/share-links/${id}/enable`, {
      method: 'PUT',
    });
  },

  delete: async (id: string) => {
    return request<{ message: string }>(`/share-links/${id}`, {
      method: 'DELETE',
    });
  },
};

// Orders API
export const ordersApi = {
  getAll: async () => {
    return request<{ orders: any[] }>('/orders');
  },
  getNextInvoiceNumber: async () => {
    return request<{ invoiceNumber: string }>('/orders/next-invoice-number');
  },
  createManual: async (body: {
    kind: 'open' | 'design';
    buyerName?: string;
    buyerPhone?: string;
    customerId?: string;
    customer?: {
      organizationName: string;
      gstNumber?: string;
      contactPersonName?: string;
      mobileNumber?: string;
      agentName?: string;
      category?: string;
      state?: string;
      city?: string;
      pincode?: string;
      discountRate?: number | null;
    };
    remarks?: string;
    priceCategory?: string;
    orderNumber?: string;
    transactionType?: string;
    agentName?: string;
    transportName?: string;
    discountRate?: number | null;
    shippingCharge?: number | null;
    orderDate?: string;
    expectedDate?: string;
    haste?: string;
    station?: string;
    parcelQuantity?: number;
    lines?: Array<{ designId: string; quantity: number; remarks?: string }>;
  }) => {
    return request<{ order?: any; orders?: any[]; manualBatchId?: string }>('/orders/manual', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  updateStatus: async (id: string, status: string) => {
    return request<{ order: any }>(`/orders/${id}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status }),
    });
  },
  getOpenForms: async () => {
    return request<{ forms: Array<{
      id: string;
      number: string;
      buyerName: string;
      customerId?: string | null;
      designCount: number;
      orderDate?: string | null;
      station?: string;
      state?: string;
      agentName?: string;
      transportName?: string;
      haste?: string;
      gstNumber?: string;
    }> }>('/orders/open-forms');
  },
  prepareSaleFromForm: async (id: string) => {
    return request<{
      form: {
        id: string;
        number: string;
        buyerName: string;
        customerId?: string | null;
        designCount: number;
        station?: string;
        state?: string;
        agentName?: string;
        transportName?: string;
        haste?: string;
        gstNumber?: string;
        remarks?: string;
      };
      items: import('../types').SalesItemMaster[];
      createdNames: string[];
      lines: Array<{
        itemMasterId: string;
        itemName: string;
        mainScreen: string;
        screenName: string;
        packing: string;
        unit: string;
        cut: number;
        pcs: number;
        rate: number;
        gstRate: number;
        hsnCode: string;
        sourceOrderNo: string;
        sourceKind: 'order_form';
      }>;
    }>(`/orders/${id}/prepare-sale`, { method: 'POST' });
  },
  updateLineCompletion: async (id: string, lineIndex: number, completed: boolean) => {
    return request<{ order: any }>(`/orders/${id}/lines/${lineIndex}/completion`, {
      method: 'PUT',
      body: JSON.stringify({ completed }),
    });
  },
  remove: async (id: string) => {
    return request<{ ok: boolean; stockRestored: boolean }>(`/orders/${id}`, {
      method: 'DELETE'
    });
  },
  update: async (id: string, body: {
    buyerName?: string;
    customerId?: string;
    customer?: {
      organizationName: string;
      gstNumber?: string;
      contactPersonName?: string;
      mobileNumber?: string;
      agentName?: string;
      category?: string;
      state?: string;
      city?: string;
      pincode?: string;
      discountRate?: number | null;
    };
    remarks?: string;
    priceCategory?: string;
    orderNumber?: string;
    agentName?: string;
    transportName?: string;
    haste?: string;
    station?: string;
    discountRate?: number | null;
    shippingCharge?: number | null;
    orderDate?: string;
    expectedDate?: string;
    lines?: Array<{ designId: string; quantity: number; remarks?: string }>;
  }) => {
    return request<{ order: any }>(`/orders/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body)
    });
  },
  createPublic: async (data: {
    token: string;
    designId: string;
    buyerName: string;
    buyerPhone?: string;
    orderSessionId?: string;
    quantity: number;
    remarks?: string;
  }) => {
    return request<{ order: any }>('/orders/public', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  getPublic: async (token: string, orderSessionId: string) => {
    const query = new URLSearchParams({ token, orderSessionId });
    return request<{ order: any | null }>(`/orders/public?${query.toString()}`);
  },
  updatePublic: async (data: {
    token: string;
    orderSessionId: string;
    designId: string;
    quantity?: number;
    remarks?: string;
    remove?: boolean;
  }) => {
    return request<{ order: any | null }>('/orders/public', {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },
};

// Sales Invoices API
export const invoicesApi = {
  getProfile: async () => {
    return request<{ profile: BusinessProfile }>('/invoices/profile');
  },
  updateProfile: async (profile: Partial<BusinessProfile>) => {
    return request<{ profile: BusinessProfile }>('/invoices/profile', {
      method: 'PUT',
      body: JSON.stringify(profile)
    });
  },
  getAll: async () => {
    return request<{ invoices: SalesInvoice[] }>('/invoices');
  },
  getById: async (id: string) => {
    return request<{ invoice: SalesInvoice }>(`/invoices/${id}`);
  },
  createFromOrder: async (orderId: string, body?: {
    invoiceDate?: string;
    defaultHsnCode?: string;
    defaultGstRate?: number;
    placeOfSupply?: string;
    notes?: string;
  }) => {
    return request<{ invoice: SalesInvoice; existing: boolean }>(`/invoices/from-order/${orderId}`, {
      method: 'POST',
      body: JSON.stringify(body || {})
    });
  },
};

// Purchase OCR / Supplier Ledger API
export const purchasesApi = {
  extractBill: async (imageDataUrl: string) => {
    return request<{ extraction: PurchaseBillExtraction }>('/purchases/extract', {
      method: 'POST',
      body: JSON.stringify({ imageDataUrl })
    });
  },
  saveBill: async (extraction: PurchaseBillExtraction, imageDataUrl?: string | null, transactionType?: string) => {
    return request<{ supplier: Supplier; bill: PurchaseBill }>('/purchases/bills', {
      method: 'POST',
      body: JSON.stringify({ extraction, imageDataUrl, transactionType })
    });
  },
  getMeta: async () => {
    return request<{
      companyName: string;
      businessState: string;
      defaultHsnCode: string;
      defaultGstRate: number;
      suppliers: Supplier[];
      items: import('../types').SalesItemMaster[];
    }>('/purchases/meta');
  },
  createEntry: async (body: Record<string, unknown>) => {
    return request<{ bill: PurchaseBill; supplier: Supplier; totals: Record<string, number> }>('/purchases/entries', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  updateEntry: async (id: string, body: Record<string, unknown>) => {
    return request<{ bill: PurchaseBill; supplier: Supplier; totals: Record<string, number> }>(`/purchases/entries/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body)
    });
  },
  deleteEntry: async (id: string) => {
    return request<{ success: boolean }>(`/purchases/entries/${id}`, { method: 'DELETE' });
  },
  getFinishReport: async (params: Record<string, string | undefined>) => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => { if (value) query.set(key, value); });
    return request<{ rows: Array<Record<string, any>>; totals: Record<string, number> }>(
      `/purchases/finish-report?${query.toString()}`
    );
  },
  getExpenseReport: async (params: Record<string, string | undefined>) => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => { if (value) query.set(key, value); });
    return request<{ rows: Array<Record<string, any>>; totals: Record<string, number> }>(
      `/purchases/expense-report?${query.toString()}`
    );
  },
  getSuppliers: async () => {
    return request<{ suppliers: Supplier[] }>('/purchases/suppliers');
  },
  getSupplierLedger: async (supplierId: string) => {
    return request<{ supplier: Supplier; ledger: SupplierLedgerEntry[]; runningBalance: number }>(`/purchases/suppliers/${supplierId}/ledger`);
  },
  getBill: async (billId: string) => {
    return request<{ bill: PurchaseBill }>(`/purchases/bills/${billId}`);
  },
};

export const salesOrdersApi = {
  getMeta: async () => {
    return request<{
      companyName: string;
      businessState: string;
      defaultHsnCode: string;
      defaultGstRate: number;
      nextOrderNo: number;
      customers: Customer[];
      items: import('../types').SalesItemMaster[];
    }>('/sales-orders/meta');
  },
  getById: async (id: string) => {
    return request<{ order: import('../types').SalesOrder; pending: import('../types').SalesOrder }>(`/sales-orders/${id}`);
  },
  create: async (body: Record<string, unknown>) => {
    return request<{ order: import('../types').SalesOrder }>('/sales-orders', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  update: async (id: string, body: Record<string, unknown>) => {
    return request<{ order: import('../types').SalesOrder }>(`/sales-orders/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body)
    });
  },
  delete: async (id: string) => {
    return request<{ success: boolean }>(`/sales-orders/${id}`, { method: 'DELETE' });
  },
  getByChallan: async (no: string, transactionType?: string, excludeId?: string) => {
    const query = new URLSearchParams();
    query.set('no', no);
    if (transactionType) query.set('transactionType', transactionType);
    if (excludeId) query.set('excludeId', excludeId);
    return request<{ entries: import('../types').SalesOrder[] }>(`/sales-orders/by-challan?${query.toString()}`);
  },
  getPending: async (params: { partyName?: string; customerId?: string; excludeId?: string; transactionType?: string }) => {
    const query = new URLSearchParams();
    if (params.customerId) query.set('customerId', params.customerId);
    if (params.partyName) query.set('partyName', params.partyName);
    if (params.excludeId) query.set('excludeId', params.excludeId);
    if (params.transactionType) query.set('transactionType', params.transactionType);
    return request<{ entries: import('../types').SalesOrder[] }>(`/sales-orders/pending?${query.toString()}`);
  },
  getBill: async (id: string) => {
    return request<{ bill: Order; sources?: import('../types').SalesOrder[] }>(`/sales-orders/bills/${id}`);
  },
  createBill: async (body: Record<string, unknown>) => {
    return request<{ bill: Order; totals: Record<string, number> }>('/sales-orders/bills', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  updateBill: async (id: string, body: Record<string, unknown>) => {
    return request<{ bill: Order; totals: Record<string, number> }>(`/sales-orders/bills/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body)
    });
  },
  deleteBill: async (id: string) => {
    return request<{ success: boolean }>(`/sales-orders/bills/${id}`, { method: 'DELETE' });
  },
  getItems: async () => {
    return request<{ items: import('../types').SalesItemMaster[] }>('/sales-orders/items');
  },
  getItemOptions: async () => {
    return request<{ options: {
      packing: string[];
      greyQuality: string[];
      type: string[];
      itemType: string[];
      screenSeries: string[];
      category: string[];
      unit: string[];
    } }>('/sales-orders/item-options');
  },
  createItem: async (body: Record<string, unknown>) => {
    return request<{ item: import('../types').SalesItemMaster }>('/sales-orders/items', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  updateItem: async (id: string, body: Record<string, unknown>) => {
    return request<{ item: import('../types').SalesItemMaster }>(`/sales-orders/items/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body)
    });
  },
  getReport: async (params: Record<string, string | undefined>) => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => { if (value) query.set(key, value); });
    return request<{ rows: Array<Record<string, any>>; totals: Record<string, number> }>(
      `/sales-orders/report?${query.toString()}`
    );
  },
  getFinishReport: async (params: Record<string, string | undefined>) => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => { if (value) query.set(key, value); });
    return request<{ rows: Array<Record<string, any>>; totals: Record<string, number> }>(
      `/sales-orders/finish-report?${query.toString()}`
    );
  },
  getLrEntry: async (params: { transactionType?: string; fromDate?: string; toDate?: string }) => {
    const query = new URLSearchParams();
    if (params.transactionType) query.set('transactionType', params.transactionType);
    if (params.fromDate) query.set('fromDate', params.fromDate);
    if (params.toDate) query.set('toDate', params.toDate);
    return request<{ companyName: string; rows: LrEntryRow[] }>(`/sales-orders/lr-entry?${query.toString()}`);
  },
  saveLrEntry: async (rows: Array<{
    id: string;
    lrNo: string;
    lrDate: string;
    weight?: number;
    freight?: number;
    transportName?: string;
    vehicleNo?: string;
    ewayBillNo?: string;
    station?: string;
    haste?: string;
    brokerName?: string;
  }>) => {
    return request<{ updated: number }>('/sales-orders/lr-entry', {
      method: 'PUT',
      body: JSON.stringify({ rows })
    });
  }
};

export interface LrEntryRow {
  id: string;
  partyName: string;
  billNo: string;
  billDate: string;
  caseNo: string;
  lrNo: string;
  lrDate: string;
  weight: number;
  freight: number;
  transportName: string;
  vehicleNo: string;
  ewayBillNo: string;
  station: string;
  haste: string;
  brokerName: string;
  phone: string;
  amount: number;
  remarks: string;
}

export interface EwayBillInfo {
  ewayBillNo: string;
  ewayBillDate?: string | null;
  validUpto?: string | null;
  status?: string | null;
  mode?: string | null;
  distance?: number | null;
  transporterId?: string | null;
}

export interface EwayBillTransportInput {
  distance?: number | string;
  transMode?: string;
  vehicleNo?: string;
  vehicleType?: string;
  transporterId?: string;
  transporterName?: string;
  transDocNo?: string;
  transDocDate?: string;
}

export interface EinvoiceInfo {
  irn: string;
  ackNo?: string | null;
  ackDate?: string | null;
  signedQr?: string | null;
  status?: string | null;
  mode?: string | null;
  cancelReason?: string | null;
}

export interface EinvoicePreview {
  mode: 'mock' | 'sandbox' | 'production';
  gstDocumentType: string;
  docNo: string;
  docDate?: string | null;
  partyName: string;
  amount: number;
  blockers: string[];
  warnings: string[];
  einvoice: EinvoiceInfo | null;
  canCancel: boolean;
  reasons: Array<{ value: string; label: string }>;
}

export interface EinvoiceListRow {
  id: string;
  partyName: string;
  billNo: string;
  date: string;
  caseNo: string;
  lrNo: string;
  lrDate: string;
  transportName: string;
  irn: string;
  status: string;
  mode: string;
  ackNo: string;
  ewayBillNo: string;
  station: string;
  haste: string;
  weight: number;
  amount: number;
  editPath: string;
  eligible: boolean;
  notNeeded: boolean;
  missing: string[];
}

export const einvoicesApi = {
  getSalesPreview: (id: string) => request<EinvoicePreview>(`/einvoices/sales/${id}`),
  getNotePreview: (id: string) => request<EinvoicePreview>(`/einvoices/notes/${id}`),
  generateSales: (id: string, dummy = false) => request<{ einvoice: EinvoiceInfo; docNo: string; warnings: string[]; mode: string }>(
    `/einvoices/sales/${id}`,
    { method: 'POST', body: JSON.stringify({ dummy }) }
  ),
  generateNote: (id: string, dummy = false) => request<{ einvoice: EinvoiceInfo; docNo: string; warnings: string[]; mode: string }>(
    `/einvoices/notes/${id}`,
    { method: 'POST', body: JSON.stringify({ dummy }) }
  ),
  cancelSales: (id: string, reason: string, remark: string) => request<{ einvoice: EinvoiceInfo | null; removed: boolean }>(
    `/einvoices/sales/${id}/cancel`,
    { method: 'POST', body: JSON.stringify({ reason, remark }) }
  ),
  cancelNote: (id: string, reason: string, remark: string) => request<{ einvoice: EinvoiceInfo | null; removed: boolean }>(
    `/einvoices/notes/${id}/cancel`,
    { method: 'POST', body: JSON.stringify({ reason, remark }) }
  ),
  listSales: (params: { fromDate: string; toDate: string; transactionType: string }) => {
    const query = new URLSearchParams(params);
    return request<{ rows: EinvoiceListRow[]; gstDocumentType: string; mode: string; companyName: string }>(`/einvoices/sales?${query}`);
  },
  listNotes: (params: { fromDate: string; toDate: string; transactionType: string }) => {
    const query = new URLSearchParams(params);
    return request<{ rows: EinvoiceListRow[]; gstDocumentType: string; mode: string; companyName: string }>(`/einvoices/notes?${query}`);
  },
  generateSalesBulk: (ids: string[], dummy = false) => request<{
    generated: Array<{ id: string; billNo: string; already?: boolean; einvoice?: EinvoiceInfo }>;
    missing: Array<{ id: string; billNo: string; details: string[] }>;
  }>(`/einvoices/sales/bulk`, { method: 'POST', body: JSON.stringify({ ids, dummy }) }),
  generateNotesBulk: (ids: string[], dummy = false) => request<{
    generated: Array<{ id: string; billNo: string; already?: boolean; einvoice?: EinvoiceInfo }>;
    missing: Array<{ id: string; billNo: string; details: string[] }>;
  }>(`/einvoices/notes/bulk`, { method: 'POST', body: JSON.stringify({ ids, dummy }) })
};

export const ewayBillsApi = {
  /** Pre-flight for the Generate dialog: mode, prefill and what is still missing. */
  getSalesPreview: async (billId: string, transport?: EwayBillTransportInput) => {
    const query = new URLSearchParams();
    Object.entries(transport || {}).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
    });
    const suffix = query.toString() ? `?${query.toString()}` : '';
    return request<{
      mode: 'mock' | 'sandbox' | 'production';
      gstDocumentType: string | null;
      docNo: string;
      docDate: string | null;
      partyName: string;
      totals: { taxableAmount: number; cgstAmount: number; sgstAmount: number; igstAmount: number; netAmount: number };
      distanceKm?: number;
      fromPincode?: string;
      toPincode?: string;
      prefill: Required<EwayBillTransportInput>;
      blockers: string[];
      errors: string[];
      warnings: string[];
      ewayBill: EwayBillInfo | null;
    }>(`/eway-bills/sales/${billId}${suffix}`);
  },
  generateForSales: async (billId: string, transport: EwayBillTransportInput) => {
    return request<{ ewayBill: EwayBillInfo; docNo: string; alert: string; warnings: string[] }>(
      `/eway-bills/sales/${billId}`,
      { method: 'POST', body: JSON.stringify(transport) }
    );
  },
  listSales: async (params: { fromDate: string; toDate: string; transactionType?: string }) => {
    const query = new URLSearchParams();
    query.set('fromDate', params.fromDate);
    query.set('toDate', params.toDate);
    if (params.transactionType) query.set('transactionType', params.transactionType);
    return request<{ rows: BulkEwayRow[] }>(`/eway-bills/sales?${query.toString()}`);
  },
  generateBulk: async (billIds: string[]) => {
    return request<{
      generated: Array<{ id: string; billNo: string; ewayBillNo: string; ewayBillDate?: string | null; already?: boolean }>;
      missing: Array<{ id: string; billNo: string; details: string[] }>;
    }>(`/eway-bills/sales/bulk`, { method: 'POST', body: JSON.stringify({ billIds }) });
  }
};

export interface BulkEwayRow {
  id: string;
  partyName: string;
  billNo: string;
  date?: string | null;
  lrNo: string;
  transporter: string;
  vehicleNo: string;
  ewayBillNo: string;
  ewayBillDate?: string | null;
  deliveryAt: string;
  gstRate: number | string;
  hsn: string;
  totalMeters: number;
  totalAmount: number;
  totalTax: number;
  editPath: string;
  missing: string[];
}

export const vouchersApi = {
  lookup: async (params: { module: string; voucher: string; transactionType?: string; accountingYear?: string }) => {
    const query = new URLSearchParams();
    query.set('module', params.module);
    query.set('voucher', params.voucher);
    if (params.transactionType) query.set('transactionType', params.transactionType);
    if (params.accountingYear) query.set('year', params.accountingYear);
    return request<{ id: string; editPath: string; kind?: string }>(`/vouchers/lookup?${query.toString()}`);
  }
};

// ERP Sales / Purchase entries
export const erpApi = {
  createSalesEntry: async (body: {
    transactionType?: string;
    customerId?: string;
    buyerName?: string;
    orderDate?: string;
    orderNumber?: string;
    agentName?: string;
    transportName?: string;
    state?: string;
    remarks?: string;
    taxableAmount?: number;
    totalTaxAmount?: number;
    grandTotal: number;
    lineItems?: Array<{ description?: string; quantity?: number; rate?: number; amount?: number }>;
  }) => {
    return request<{ order: Order }>('/orders/erp-sales', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  }
};

// Account Ledger API
export const ledgerApi = {
  getParties: async (partyType: 'customer' | 'supplier' | 'all' = 'all') => {
    return request<{ partyType: string; parties: AccountLedgerParty[] }>(`/ledger/parties?partyType=${partyType}`);
  },
  getFinalAccounts: async (params: Record<string, string | undefined>) => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => { if (value) query.set(key, value); });
    return request<{
      view: string;
      period: { fromDate?: string | null; toDate?: string | null; asOnDate?: string | null };
      summary: Record<string, number>;
      rows?: Array<Record<string, any>>;
      assets?: Array<Record<string, any>>;
      liabilities?: Array<Record<string, any>>;
      trading?: { rows?: Array<Record<string, any>>; totals?: Record<string, number> };
      pl?: { rows?: Array<Record<string, any>>; totals?: Record<string, number> };
      balance?: {
        assets?: Array<Record<string, any>>;
        liabilities?: Array<Record<string, any>>;
        totals?: Record<string, number>;
      };
      totals: Record<string, number>;
    }>(`/ledger/final-accounts?${query.toString()}`);
  },
  getFinalAccountsDrill: async (params: Record<string, string | undefined>) => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => { if (value) query.set(key, value); });
    return request<{
      drillKey: string;
      level: string;
      title?: string;
      partyName?: string | null;
      account?: string | null;
      period: { fromDate?: string | null; toDate?: string | null; asOnDate?: string | null };
      rows: Array<Record<string, any>>;
      totals: Record<string, number>;
    }>(`/ledger/final-accounts/drill?${query.toString()}`);
  },
  getAccountLedger: async (params: {
    partyName: string;
    partyType?: string | null;
    supplierId?: string | null;
    customerId?: string | null;
    fromDate?: string | null;
    toDate?: string | null;
  }) => {
    const query = new URLSearchParams();
    if (params.partyName) query.set('partyName', params.partyName);
    if (params.partyType) query.set('partyType', params.partyType);
    if (params.supplierId) query.set('supplierId', params.supplierId);
    if (params.customerId) query.set('customerId', params.customerId);
    if (params.fromDate) query.set('fromDate', params.fromDate);
    if (params.toDate) query.set('toDate', params.toDate);
    return request<{
      partyType: string;
      partyName: string;
      supplierId?: string | null;
      customerId?: string | null;
      fromDate?: string | null;
      toDate?: string | null;
      openingDebit?: number;
      openingCredit?: number;
      openingBalance?: number;
      openingBalanceType?: 'DR' | 'CR';
      ledger: AccountLedgerEntry[];
      runningBalance: number;
      balanceType: 'DR' | 'CR';
      totalDebit: number;
      totalCredit: number;
    }>(`/ledger/account?${query.toString()}`);
  },
  getCustomerLedger: async (partyName: string) => {
    return request<{
      partyType: string;
      partyName: string;
      ledger: AccountLedgerEntry[];
      runningBalance: number;
      balanceType: 'DR' | 'CR';
      totalDebit: number;
      totalCredit: number;
    }>(`/ledger/customer?partyName=${encodeURIComponent(partyName)}`);
  },
  getSupplierLedger: async (supplierId: string) => {
    return request<{
      partyType: string;
      partyName: string;
      supplierId: string;
      ledger: AccountLedgerEntry[];
      runningBalance: number;
      balanceType: 'DR' | 'CR';
      totalDebit: number;
      totalCredit: number;
    }>(`/ledger/supplier/${supplierId}`);
  },
  getEntryDetail: async (sourceType: string, sourceId: string) => {
    return request<{ detail: LedgerEntryDetail }>(`/ledger/entry/${sourceType}/${sourceId}`);
  },
  getInterestDefaults: async (params: {
    partyName: string;
    partyType?: string | null;
    supplierId?: string | null;
    customerId?: string | null;
  }) => {
    const query = new URLSearchParams();
    query.set('partyName', params.partyName);
    if (params.partyType) query.set('partyType', params.partyType);
    if (params.supplierId) query.set('supplierId', params.supplierId);
    if (params.customerId) query.set('customerId', params.customerId);
    return request<{
      partyName: string;
      contactPersonName?: string | null;
      address?: string | null;
      city?: string | null;
      state?: string | null;
      masterGraceDays: number;
      masterInterestRate: number;
      dhara: number;
    }>(`/ledger/interest-defaults?${query.toString()}`);
  },
  getInterestReport: async (payload: Record<string, any>) => {
    return request<import('../utils/interestCalculation').InterestReport>('/ledger/interest-report', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }
};

// ERP Users / Auth API
export const erpUsersApi = {
  getAll: async () => {
    return request<{ users: ErpUserAccount[] }>('/erp-users');
  },
  getCount: async () => {
    return request<{ count: number }>('/erp-users/count');
  },
  create: async (body: { name: string; password: string; accessLevel: ErpAccessLevel }) => {
    return request<{ user: ErpUserAccount }>('/erp-users', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  update: async (id: string, body: { name?: string; password?: string; accessLevel?: ErpAccessLevel; isActive?: boolean }) => {
    return request<{ user: ErpUserAccount }>(`/erp-users/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body)
    });
  },
  delete: async (id: string) => {
    return request<{ success: boolean }>(`/erp-users/${id}`, { method: 'DELETE' });
  }
};

export const erpAuthApi = {
  getStatus: async () => {
    return request<{
      requiresLogin: boolean;
      userCount: number;
      currentAccountingYear: string;
      accountingYears: string[];
    }>('/erp-auth/status');
  },
  login: async (body: { name: string; password: string; accountingYear?: string }) => {
    return request<{ session: ErpSession }>('/erp-auth/login', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  }
};

// Bank Payment / Receipts API
export const bankEntriesApi = {
  getTransactionTypes: async () => {
    return request<{ types: Array<{ value: string; label: string; category: string }> }>('/bank-entries/transaction-types');
  },
  getNextTypeBillNumber: async (params: { transactionType: string; source?: 'order' | 'purchase_bill' }) => {
    const queryParams = new URLSearchParams();
    queryParams.set('transactionType', params.transactionType);
    if (params.source) queryParams.set('source', params.source);
    return request<{ transactionType: string; typeBillNumber: number }>(`/bank-entries/next-type-bill-number?${queryParams.toString()}`);
  },
  getNextVoucher: async (transactionType?: string) => {
    const query = transactionType ? `?transactionType=${encodeURIComponent(transactionType)}` : '';
    return request<{ voucherNumber: string; companyName: string; transactionType?: string }>(`/bank-entries/next-voucher${query}`);
  },
  getBalances: async (params: { bankName?: string; partyName?: string; partyType?: 'customer' | 'supplier' | 'other' }) => {
    const queryParams = new URLSearchParams();
    if (params.bankName) queryParams.set('bankName', params.bankName);
    if (params.partyName) queryParams.set('partyName', params.partyName);
    if (params.partyType) queryParams.set('partyType', params.partyType);
    const query = queryParams.toString();
    return request<{ bankBalance: number; partyBalance: number }>(`/bank-entries/balances${query ? `?${query}` : ''}`);
  },
  getPendingBills: async (params: {
    partyName: string;
    partyType?: 'customer' | 'supplier' | 'other';
    transactionType?: string;
    excludeEntryId?: string;
  }) => {
    const queryParams = new URLSearchParams();
    queryParams.set('partyName', params.partyName);
    if (params.partyType) queryParams.set('partyType', params.partyType);
    if (params.transactionType) queryParams.set('transactionType', params.transactionType);
    if (params.excludeEntryId) queryParams.set('excludeEntryId', params.excludeEntryId);
    return request<{
      bills: BankPendingBill[];
      unadjusted?: BankPendingBill[];
      notes?: BankPendingBill[];
      noteCount?: number;
      billCount?: number;
      unadjCount?: number;
    }>(`/bank-entries/pending-bills?${queryParams.toString()}`);
  },
  getOutstandingReport: async (params: Record<string, string | undefined>) => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value) query.set(key, value);
    });
    return request<{
      view: string;
      partyType: string;
      asOnDate: string;
      agingBuckets: string[];
      rows: Array<Record<string, any>>;
      parties: Array<Record<string, any>>;
      totals: Record<string, number>;
    }>(`/bank-entries/outstanding-report?${query.toString()}`);
  },
  getBankAccounts: async () => {
    return request<{ accounts: Array<{ name: string; balance: number; accountType?: string }>; defaultBankName?: string }>('/bank-entries/bank-accounts');
  },
  getCompletedOrderParties: async () => {
    return request<{ parties: CompletedOrderParty[] }>('/bank-entries/completed-order-parties');
  },
  getPurchaseBillParties: async () => {
    return request<{ parties: PurchaseBillParty[] }>('/bank-entries/purchase-bill-parties');
  },
  getAll: async (params?: { search?: string; entryType?: 'all' | 'payment' | 'receipt' }) => {
    const queryParams = new URLSearchParams();
    if (params?.search) queryParams.set('search', params.search);
    if (params?.entryType && params.entryType !== 'all') queryParams.set('entryType', params.entryType);
    const query = queryParams.toString();
    return request<{ entries: BankEntry[] }>(`/bank-entries${query ? `?${query}` : ''}`);
  },
  getById: async (id: string) => {
    return request<{ entry: BankEntry }>(`/bank-entries/${id}`);
  },
  create: async (entry: Omit<BankEntry, 'id' | 'userId' | 'createdAt' | 'updatedAt'>) => {
    return request<{ entry: BankEntry }>('/bank-entries', {
      method: 'POST',
      body: JSON.stringify(entry)
    });
  },
  update: async (id: string, entry: Partial<BankEntry>) => {
    return request<{ entry: BankEntry }>(`/bank-entries/${id}`, {
      method: 'PUT',
      body: JSON.stringify(entry)
    });
  },
  delete: async (id: string) => {
    return request<{ ok: boolean }>(`/bank-entries/${id}`, {
      method: 'DELETE'
    });
  },
  reconciliation: async (params: { bankName: string; fromDate?: string; toDate?: string }) => {
    const query = new URLSearchParams();
    query.set('bankName', params.bankName);
    if (params.fromDate) query.set('fromDate', params.fromDate);
    if (params.toDate) query.set('toDate', params.toDate);
    return request<{
      companyName: string;
      bankName: string;
      accountType: string;
      fromDate: string;
      toDate: string;
      broughtForward: number;
      rows: Array<{
        id: string;
        date: string;
        drawee: string;
        chequeNumber: string;
        voucherNumber: string;
        referenceAccount: string;
        receipt: number;
        payment: number;
        chequeDate: string;
        reconDate: string;
        editPath: string;
      }>;
      bookReceipt: number;
      bookPayment: number;
      bookBalance: number;
    }>(`/bank-entries/reconciliation?${query.toString()}`);
  },
  saveReconciliation: async (id: string, reconDate: string) => {
    return request<{ id: string; reconDate: string }>(`/bank-entries/${id}/reconciliation`, {
      method: 'PATCH',
      body: JSON.stringify({ reconDate })
    });
  },
  chequeReturn: async (id: string, body: { returnDate: string; represent: boolean }) => {
    return request<{ entry: BankEntry; payment: BankEntry; deposit: BankEntry | null }>(`/bank-entries/${id}/cheque-return`, {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
};

export const creditDebitNotesApi = {
  getTypes: async () => {
    return request<{ types: Array<{ value: string; label: string; noteKind: string; noteSide: string; partyType: string }> }>('/credit-debit-notes/types');
  },
  getNextVoucher: async (noteType: string) => {
    return request<{ voucherNumber: number; companyName: string; businessState: string; noteType: any }>(`/credit-debit-notes/next-voucher?noteType=${encodeURIComponent(noteType)}`);
  },
  calculate: async (body: Record<string, unknown>) => {
    return request<{ totals: Record<string, number | string>; businessState: string }>('/credit-debit-notes/calculate', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  getAll: async (noteType?: string) => {
    const query = noteType ? `?noteType=${encodeURIComponent(noteType)}` : '';
    return request<{ notes: CreditDebitNote[] }>(`/credit-debit-notes${query}`);
  },
  create: async (body: Record<string, unknown>) => {
    return request<{ note: CreditDebitNote }>('/credit-debit-notes', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  getById: async (id: string) => {
    return request<{ note: CreditDebitNote }>(`/credit-debit-notes/${id}`);
  },
  update: async (id: string, body: Record<string, unknown>) => {
    return request<{ note: CreditDebitNote }>(`/credit-debit-notes/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body)
    });
  },
  delete: async (id: string) => {
    return request<{ success: boolean }>(`/credit-debit-notes/${id}`, { method: 'DELETE' });
  }
};

export const erpMastersApi = {
  list: (kind: 'haste' | 'transport' | 'labels' | 'opening-stock') =>
    request<{ rows: Array<Record<string, unknown>> }>(`/erp-masters/${kind}`),
  create: (kind: 'haste' | 'transport' | 'labels' | 'opening-stock', body: Record<string, unknown>) =>
    request<{ row: Record<string, unknown> }>(`/erp-masters/${kind}`, { method: 'POST', body: JSON.stringify(body) }),
  update: (kind: 'haste' | 'transport' | 'labels' | 'opening-stock', id: string, body: Record<string, unknown>) =>
    request<{ row: Record<string, unknown> }>(`/erp-masters/${kind}/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(body) }),
  remove: (kind: 'haste' | 'transport' | 'labels' | 'opening-stock', id: string) =>
    request<{ success: boolean }>(`/erp-masters/${kind}/${encodeURIComponent(id)}`, { method: 'DELETE' })
};

export const cashBookApi = {
  get: (fromDate?: string, toDate?: string) => {
    const query = new URLSearchParams();
    if (fromDate) query.set('fromDate', fromDate);
    if (toDate) query.set('toDate', toDate);
    const qs = query.toString();
    return request<{
      account: string;
      openingBalance: number;
      openingBalanceType: string;
      closingBalance: number;
      closingBalanceType: string;
      receipts: number;
      payments: number;
      rows: Array<{
        id: string;
        date: string;
        voucherNumber: string;
        particulars: string;
        remarks: string;
        receipt: number;
        payment: number;
        runningBalance: number;
        balanceType: string;
        editPath: string;
      }>;
    }>(`/reports/cash-book${qs ? `?${qs}` : ''}`);
  }
};

export const purchaseGoods194qApi = {
  get: async (month: string, all: boolean) => {
    return request<{
      month: string;
      from: string;
      to: string;
      fyStart: string;
      threshold: number;
      tdsPercent: number;
      all: boolean;
      rows: Array<{
        supplierId: string | null;
        partyName: string;
        pan: string;
        purchaseEarlier: number;
        purchasePeriod: number;
        totalPurchase: number;
        tdsApplicable: number;
        tdsPercent: number;
        tdsAmount: number;
      }>;
      totals: {
        purchaseEarlier: number;
        purchasePeriod: number;
        totalPurchase: number;
        tdsApplicable: number;
        tdsAmount: number;
      };
    }>(`/reports/purchase-goods-194q?month=${encodeURIComponent(month)}&all=${all ? '1' : '0'}`);
  },
  generate: (month: string, all: boolean) => request<{
    month: string;
    createdCount: number;
    skippedCount: number;
    created: Array<{ id: string; partyName: string; noteNumber: string; tdsApplicable: number; tdsAmount: number; editPath: string }>;
    skipped: Array<{ partyName: string; noteNumber: string; reason: string }>;
  }>('/reports/purchase-goods-194q/generate', {
    method: 'POST',
    body: JSON.stringify({ month, all })
  })
};

export const journalVouchersApi = {
  getNextVoucher: async (year?: string) => {
    const query = year ? `?year=${encodeURIComponent(year)}` : '';
    return request<{
      transactionType: string;
      typeBillNumber: number;
      voucherNumber: string;
      companyName: string;
      warnOnManualEntry: boolean;
    }>(`/journal-vouchers/next-voucher${query}`);
  },
  getAll: async (year?: string) => {
    const query = year ? `?year=${encodeURIComponent(year)}` : '';
    return request<{ vouchers: JournalVoucher[] }>(`/journal-vouchers${query}`);
  },
  getById: async (id: string) => {
    return request<{ voucher: JournalVoucher }>(`/journal-vouchers/${id}`);
  },
  create: async (body: Record<string, unknown>) => {
    return request<{ voucher: JournalVoucher }>('/journal-vouchers', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  update: async (id: string, body: Record<string, unknown>) => {
    return request<{ voucher: JournalVoucher }>(`/journal-vouchers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body)
    });
  },
  delete: async (id: string) => {
    return request<{ success: boolean }>(`/journal-vouchers/${id}`, { method: 'DELETE' });
  }
};

export const greyPurchasesApi = {
  getMeta: async () => {
    return request<{
      companyName: string;
      businessState: string;
      businessGstin: string;
      defaultHsnCode: string;
      defaultGstRate: number;
      nextSrNo: number;
      nextTypeBillNumber?: number | null;
      states: string[];
      stateCodes: Array<{ code: string; name: string }>;
    }>('/grey-purchases/meta');
  },
  calculate: async (body: Record<string, unknown>) => {
    return request<{ totals: Record<string, number | string> }>('/grey-purchases/calculate', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  getAll: async () => {
    return request<{ entries: GreyPurchase[] }>('/grey-purchases');
  },
  getGodownInventory: async (filter = 'all') => {
    const query = filter && filter !== 'all' ? `?filter=${encodeURIComponent(filter)}` : '';
    return request<{
      filter: string;
      rows: Array<{
        id: string;
        date: string;
        srNo?: number | null;
        billNo?: string | null;
        partyName: string;
        brokerName?: string | null;
        quality?: string | null;
        taka: number;
        mts: number;
        despatchTaka: number;
        despatchMts: number;
        stockTaka: number;
        rate: number;
        grossAmount: number;
        payableAmount: number;
        netAmount: number;
        stockMts: number;
        sourceType: string;
        sourceLabel: string;
        godown: string;
      }>;
      groups: Array<{
        key: string;
        label: string;
        rows: Array<{
          id: string;
          date: string;
          srNo?: number | null;
          billNo?: string | null;
          partyName: string;
          brokerName?: string | null;
          quality?: string | null;
          taka: number;
          mts: number;
          despatchTaka: number;
          despatchMts: number;
          stockTaka: number;
          rate: number;
          grossAmount: number;
          payableAmount: number;
          netAmount: number;
          stockMts: number;
          sourceType: string;
          sourceLabel: string;
          godown: string;
        }>;
        totals: {
          taka: number;
          mts: number;
          grossAmount: number;
          payableAmount: number;
          netAmount: number;
          stockMts: number;
          entries: number;
        };
      }>;
      summary: Array<{
        quality: string;
        taka: number;
        mts: number;
        grossAmount: number;
        netAmount: number;
        entries: number;
      }>;
      totals: {
        taka: number;
        mts: number;
        despatchTaka: number;
        stockTaka: number;
        grossAmount: number;
        payableAmount: number;
        netAmount: number;
        stockMts: number;
        entries: number;
      };
    }>(`/grey-purchases/godown-inventory${query}`);
  },
  getById: async (id: string) => {
    return request<{
      entry: GreyPurchase;
      dispatches: GreyDispatch[];
      stockSummary: {
        recTaka: number;
        recMts: number;
        despatchTaka: number;
        despatchMts: number;
        stockTaka: number;
        stockMts: number;
      };
    }>(`/grey-purchases/${id}`);
  },
  create: async (body: Record<string, unknown>) => {
    return request<{ entry: GreyPurchase }>('/grey-purchases', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  update: async (id: string, body: Record<string, unknown>) => {
    return request<{ entry: GreyPurchase }>(`/grey-purchases/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body)
    });
  },
  delete: async (id: string) => request<{ success: boolean }>(`/grey-purchases/${id}`, { method: 'DELETE' })
};

export const greyDispatchesApi = {
  getMeta: async () => {
    return request<{
      companyName: string;
      nextSrNo: number;
      nextChallanNo: number;
      transactionTypes: string[];
      mills: string[];
    }>('/grey-dispatches/meta');
  },
  getGreyReceipts: async (purSr?: number | string, opts?: { transactionType?: string }) => {
    const query = new URLSearchParams();
    if (purSr != null && String(purSr).trim() !== '') query.set('purSr', String(purSr));
    if (opts?.transactionType) query.set('transactionType', opts.transactionType);
    const qs = query.toString();
    return request<{ entries: GreyReceiptSummary[]; transactionType?: string }>(
      `/grey-dispatches/grey-receipts${qs ? `?${qs}` : ''}`
    );
  },
  getAvailableTakas: async (greyPurchaseId: string, opts?: { transactionType?: string; excludeDispatchId?: string }) => {
    const query = new URLSearchParams();
    if (opts?.transactionType) query.set('transactionType', opts.transactionType);
    if (opts?.excludeDispatchId) query.set('excludeDispatchId', opts.excludeDispatchId);
    const qs = query.toString();
    return request<{
      purchase: GreyReceiptSummary;
      availableRows: GreyTakaDetailRow[];
      dispatchedSrNos: number[];
      transactionType?: string;
    }>(`/grey-dispatches/grey-receipts/${greyPurchaseId}/available-takas${qs ? `?${qs}` : ''}`);
  },
  getAll: async () => {
    return request<{ entries: GreyDispatch[] }>('/grey-dispatches');
  },
  getById: async (id: string) => {
    return request<{ entry: GreyDispatch }>(`/grey-dispatches/${id}`);
  },
  getMillDispatchReport: async (filter = 'all') => {
    const query = filter && filter !== 'all' ? `?filter=${encodeURIComponent(filter)}` : '';
    return request<{
      filter: string;
      companyName: string;
      reportDate: string;
      rows: Array<{
        id: string;
        greyPurchaseId: string;
        date: string;
        srNo?: number | null;
        challanNo?: string | null;
        purSr?: number | null;
        millName: string;
        weaverName?: string | null;
        brokerName?: string | null;
        quality?: string | null;
        taka: number;
        mts: number;
        balTaka: number;
        balMts: number;
        rate: number;
        balAmount: number;
        dispatchAmount: number;
        remark?: string | null;
        vehicleNo?: string | null;
        ewayBillNo?: string | null;
        transactionType?: string | null;
      }>;
      groups: Array<{
        key: string;
        label: string;
        rows: Array<{
          id: string;
          greyPurchaseId: string;
          date: string;
          srNo?: number | null;
          challanNo?: string | null;
          purSr?: number | null;
          millName: string;
          weaverName?: string | null;
          brokerName?: string | null;
          quality?: string | null;
          taka: number;
          mts: number;
          balTaka: number;
          balMts: number;
          rate: number;
          balAmount: number;
          dispatchAmount: number;
        }>;
        totals: {
          taka: number;
          mts: number;
          balTaka: number;
          balMts: number;
          balAmount: number;
          entries: number;
        };
      }>;
      millSegments: Array<{
        millName: string;
        qualities: Array<{
          quality: string;
          taka: number;
          mts: number;
          balTaka: number;
          balMts: number;
          balAmount: number;
          rate: number;
          entries: number;
        }>;
        subtotal: {
          taka: number;
          mts: number;
          balTaka: number;
          balMts: number;
          balAmount: number;
          rate: number;
          entries: number;
        };
      }>;
      summary: Array<{
        mill: string;
        taka: number;
        mts: number;
        balAmount: number;
        entries: number;
      }>;
      totals: {
        taka: number;
        mts: number;
        balTaka: number;
        balMts: number;
        balAmount: number;
        rate: number;
        entries: number;
      };
    }>(`/grey-dispatches/mill-dispatch-report${query}`);
  },
  create: async (body: Record<string, unknown>) => {
    return request<{ entry: GreyDispatch }>('/grey-dispatches', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  update: async (id: string, body: Record<string, unknown>) => {
    return request<{ entry: GreyDispatch }>(`/grey-dispatches/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body)
    });
  },
  delete: async (id: string) => request<{ success: boolean }>(`/grey-dispatches/${id}`, { method: 'DELETE' })
};

export const greyPurchaseReturnsApi = {
  getMeta: async () => {
    return request<{
      companyName: string;
      businessState: string;
      defaultHsnCode: string;
      defaultGstRate: number;
      nextVoucherNo: number;
      nextChallanNo: number;
      entryTypes: string[];
      greyTypes: string[];
      saleAccounts: string[];
      states: string[];
    }>('/grey-purchase-returns/meta');
  },
  calculate: async (body: Record<string, unknown>) => {
    return request<{ totals: Record<string, number | string> }>('/grey-purchase-returns/calculate', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  getAll: async () => {
    return request<{ entries: GreyPurchaseReturn[] }>('/grey-purchase-returns');
  },
  getById: async (id: string) => {
    return request<{ entry: GreyPurchaseReturn }>(`/grey-purchase-returns/${id}`);
  },
  create: async (body: Record<string, unknown>) => {
    return request<{ entry: GreyPurchaseReturn }>('/grey-purchase-returns', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  update: async (id: string, body: Record<string, unknown>) => {
    return request<{ entry: GreyPurchaseReturn }>(`/grey-purchase-returns/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body)
    });
  },
  delete: async (id: string) => request<{ success: boolean }>(`/grey-purchase-returns/${id}`, { method: 'DELETE' })
};

export const stockApi = {
  getReport: async (params?: { stockType?: string; fromDate?: string; toDate?: string }) => {
    const query = new URLSearchParams();
    if (params?.stockType) query.set('stockType', params.stockType);
    if (params?.fromDate) query.set('fromDate', params.fromDate);
    if (params?.toDate) query.set('toDate', params.toDate);
    const qs = query.toString();
    return request<{
      stockType: string;
      fromDate?: string | null;
      toDate?: string | null;
      movements: Array<{
        id: string;
        source: string;
        date: string;
        stockType: string;
        stockEffect: number;
        inferred: boolean;
        direction: 'IN' | 'OUT';
        transactionType: string;
        voucherNo: string;
        billNo: string;
        partyName: string;
        quality: string;
        itemName: string;
        pcs: number;
        mts: number;
        signedPcs: number;
        signedMts: number;
        runningPcs: number;
        runningMts: number;
        editPath: string;
      }>;
      balances: Array<{
        stockType: string;
        item: string;
        inPcs: number;
        inMts: number;
        outPcs: number;
        outMts: number;
        closingPcs: number;
        closingMts: number;
        entries: number;
      }>;
      totalsByType: Array<{
        stockType: string;
        inPcs: number;
        inMts: number;
        outPcs: number;
        outMts: number;
        closingPcs: number;
        closingMts: number;
        entries: number;
      }>;
      totals: {
        inPcs: number;
        inMts: number;
        outPcs: number;
        outMts: number;
        closingPcs: number;
        closingMts: number;
        entries: number;
      };
    }>(`/stock/report${qs ? `?${qs}` : ''}`);
  }
};

export type GstTotals = { taxable: number; igst: number; cgst: number; sgst: number; cess: number };

export type GstDocRef = {
  id: string;
  source: string;
  editPath: string;
  docNo: string;
  date: string;
  partyName: string;
  transactionType: string;
  taxable: number;
  tax: number;
  invoiceValue: number;
};

export type GstProblem = {
  severity: 'error' | 'warning';
  issue: string;
  id: string;
  source: string;
  editPath: string;
  docNo: string;
  date: string;
  partyName: string;
  partyGstin: string;
  transactionType: string;
  direction: string;
};

export type Gstr1Report = {
  period: string;
  fromDate: string;
  toDate: string;
  company: { name: string; gstin: string; stateCode: string; state: string };
  b2clLimit: number;
  summary: Array<GstTotals & { section: string; label: string; documents: number; value: number; recipients?: number; cancelled?: number }>;
  liability: GstTotals & { tax: number };
  b2b: Array<GstDocRef & GstTotals & { gstin: string; receiverName: string; invoiceNo: string; invoiceDate: string; pos: string; reverseCharge: string; invoiceType: string; rate: number }>;
  b2cl: Array<GstDocRef & GstTotals & { invoiceNo: string; invoiceDate: string; pos: string; rate: number }>;
  b2cs: Array<GstTotals & { type: string; pos: string; rate: number; docs: GstDocRef[] }>;
  cdnr: Array<GstDocRef & GstTotals & { gstin: string; receiverName: string; noteNo: string; noteDate: string; noteType: string; pos: string; noteValue: number; rate: number }>;
  cdnur: Array<GstDocRef & GstTotals & { urType: string; noteNo: string; noteDate: string; noteType: string; pos: string; noteValue: number; rate: number }>;
  exemp: Array<{ description: string; nilRated: number; exempted: number; nonGst: number; docs: GstDocRef[] }>;
  hsnB2b: Array<GstTotals & { hsn: string; description: string; uqc: string; qty: number; totalValue: number; rate: number; docs: GstDocRef[] }>;
  hsnB2c: Array<GstTotals & { hsn: string; description: string; uqc: string; qty: number; totalValue: number; rate: number; docs: GstDocRef[] }>;
  docs: Array<{ nature: string; transactionType: string; fromNo: string; toNo: string; totalNumber: number; cancelled: number; docs: GstDocRef[] }>;
  problems: GstProblem[];
};

export type Gstr3bAmounts = GstTotals & { billAmount: number; ledgerAmount: number; count: number };

export type Gstr3bRegisterReport = {
  period: string;
  company: { name: string; gstin: string; stateCode: string };
  hasStatement: boolean;
  statementSource: string | null;
  register: Array<{
    type3b: string;
    totals: Gstr3bAmounts;
    subTypes: Array<{
      subType: string;
      table: string;
      totals: Gstr3bAmounts;
      tranTypes: Array<{
        transactionType: string;
        totals: Gstr3bAmounts;
        docs: Array<GstTotals & {
          id: string; source: string; editPath: string; date: string; docNo: string; partyBillNo: string;
          partyName: string; partyGstin: string; pos: string; billAmount: number; ledgerAmount: number;
        }>;
      }>;
    }>;
  }>;
  forms: {
    table31: Array<Gstr3bAmounts & { code: string; label: string }>;
    table32: Array<Gstr3bAmounts & { pos: string }>;
    table4: Array<Gstr3bAmounts & { code: string; label: string }>;
    itcCheck: { reconciled: Gstr3bAmounts; unreconciled: Gstr3bAmounts } | null;
    table5: Array<Gstr3bAmounts & { code: string; label: string }>;
    table61: Array<{ head: string; liability: number; paidByIgst: number; paidByCgst: number; paidBySgst: number; cash: number; creditCarriedForward: number }>;
  };
};

export type GstPortalStatementInfo = {
  id: string;
  period: string;
  source: '2B' | '2A';
  fileName: string | null;
  rowCount: number;
  createdAt: string;
  updatedAt?: string;
};

type GstMatchSide = {
  taxable: number; igst: number; cgst: number; sgst: number; tax: number; value: number; date: string;
};

export type Gstr2bMatchReport = {
  period: string;
  statement: GstPortalStatementInfo | null;
  portalTotal: GstTotals & { tax: number };
  fromDate: string;
  toDate: string;
  windowStart: string;
  summary: Array<{ status: string; help: string; count: number; bookTax: number; portalTax: number }>;
  savedRows: Array<{
    id: string; method: 'MATCHED' | 'DIRECT'; status: string; gstin: string; partyName: string;
    billNo: string; billDate: string; portalDocNo: string; portalDate: string; bookTax: number; portalTax: number; reconciledAt: string;
  }>;
  rows: Array<{
    rowKey: string;
    bookSource: string;
    status: string;
    remark: string;
    gstin: string;
    partyName: string;
    editPath: string;
    book: (GstMatchSide & { voucherNo: string; billNo: string; transactionType: string; refs: Array<{ id: string; editPath: string; docNo: string; date: string }> }) | null;
    portal: (GstMatchSide & { docNo: string; kind: string; pos: string; period: string; itcAvailable: string; reason: string }) | null;
    taxableDiff: number;
    taxDiff: number;
  }>;
};

async function downloadFile(endpoint: string, fallbackName: string) {
  const token = localStorage.getItem('auth_token');
  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: response.statusText }));
    throw new ApiError(response.status, error.error || error.message || 'Download failed');
  }
  const disposition = response.headers.get('Content-Disposition') || '';
  const fileName = disposition.match(/filename="?([^";]+)"?/)?.[1] || fallbackName;
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export type PhotoEntryKind = 'purchase' | 'expense' | 'grey_purchase' | 'mill_receipt' | 'work_receipt' | 'sales' | 'note' | 'bank';

export type PhotoExtractionLine = {
  description: string; hsn: string; takas: number; pcs: number; cut: number; mts: number; qty: number;
  unit: string; rate: number; amount: number; gstRate: number; lessFold?: number;
};

export type PhotoExtraction = {
  party: { name: string; gstin: string; mobile: string; address: string; city: string; state: string; pincode: string; pan: string };
  docNo: string;
  docDate: string;
  refDocNo: string;
  refDocDate: string;
  challanNo: string;
  orderNo: string;
  lotNo: string;
  broker: string;
  transport: { name: string; lrNo: string; vehicleNo: string };
  hsn: string;
  lines: PhotoExtractionLine[];
  takaCount: number;
  totalMts: number;
  totalPcs: number;
  grossAmount: number;
  discountPercent: number;
  discountAmount: number;
  otherAdd: number;
  otherLess: number;
  taxableAmount: number;
  gstRate: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  tdsAmount: number;
  tcsAmount: number;
  roundOff: number;
  totalAmount: number;
  payment: { mode: string; bankName: string; chequeNo: string; utr: string; amount: number };
  remarks: string;
  confidence: 'high' | 'medium' | 'low';
  unclear: string[];
};

export type PhotoBillRead = { extraction: PhotoExtraction; warnings: string[]; label?: string };

export const photoEntryApi = {
  extract: (kind: PhotoEntryKind, images: string[], series?: string, bulk = false) => request<{ extraction: PhotoExtraction; warnings: string[]; bills?: PhotoBillRead[] }>('/photo-entry/extract', {
    method: 'POST',
    body: JSON.stringify({ kind, images, series: series || '', bulk })
  })
};

export const gstApi = {
  getGstr1: (period: string) => request<Gstr1Report>(`/gst/gstr-1?period=${encodeURIComponent(period)}`),
  downloadGstr1Excel: (period: string) => downloadFile(`/gst/gstr-1/excel?period=${encodeURIComponent(period)}`, `GSTR1_${period}.xlsx`),
  getGstr3bRegister: (period: string) => request<Gstr3bRegisterReport>(`/gst/gstr-3b-register?period=${encodeURIComponent(period)}`),
  downloadGstr3bRegisterExcel: (period: string) => downloadFile(`/gst/gstr-3b-register/excel?period=${encodeURIComponent(period)}`, `GSTR3B_Register_${period}.xlsx`),
  getProblems: (period: string) => request<{ period: string; invalidGstins: GstProblem[]; problems: GstProblem[] }>(`/gst/problems?period=${encodeURIComponent(period)}`),
  listStatements: () => request<{ statements: GstPortalStatementInfo[] }>('/gst/portal-statements'),
  uploadStatement: (payload: { period: string; source: '2B' | '2A'; fileName: string; contentBase64: string }) => request<{ statement: GstPortalStatementInfo }>('/gst/portal-statements', {
    method: 'POST',
    body: JSON.stringify(payload)
  }),
  deleteStatement: (id: string) => request<{ ok: boolean }>(`/gst/portal-statements/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getGstr2bMatch: (period: string, prevYear = false) => request<Gstr2bMatchReport>(`/gst/gstr-2b-match?period=${encodeURIComponent(period)}${prevYear ? '&prevYear=1' : ''}`),
  downloadGstr2bMatchExcel: (period: string, prevYear = false) => downloadFile(`/gst/gstr-2b-match/excel?period=${encodeURIComponent(period)}${prevYear ? '&prevYear=1' : ''}`, `GSTR2B_Matching_${period}.xlsx`),
  saveReconciliation: (payload: { period: string; prevYear: boolean; mode: 'matched' | 'direct'; rowKeys?: string[] }) => request<{ saved: number }>('/gst/reconciliations', {
    method: 'POST',
    body: JSON.stringify(payload)
  }),
  undoReconciliation: (id: string) => request<{ ok: boolean }>(`/gst/reconciliations/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  editMatchBillNo: (payload: { period: string; prevYear: boolean; rowKey: string; bookBillNo?: string; portalDocNo?: string }) => request<{ ok: boolean }>('/gst/gstr-2b-match/bill-no', {
    method: 'POST',
    body: JSON.stringify(payload)
  }),
  getItc04: (fromDate: string, toDate: string) => request<{
    fromDate: string | null;
    toDate: string | null;
    sent: Array<{ id: string; date: string; challanNo: string; series: string; jobWorker: string; gstin: string; goods: string; hsn: string; pcs: number; mts: number; editPath: string }>;
    received: Array<{ id: string; date: string; challanNo: string; series: string; jobWorker: string; gstin: string; goods: string; hsn: string; pcs: number; mts: number; originalChallan?: string; editPath: string }>;
    sentPcs: number;
    sentMts: number;
    receivedPcs: number;
    receivedMts: number;
  }>(`/gst/itc-04?fromDate=${encodeURIComponent(fromDate)}&toDate=${encodeURIComponent(toDate)}`)
};

export const millReceiptsApi = {
  getMeta: async () => {
    return request<{
      companyName: string;
      businessState: string;
      defaultHsnCode: string;
      defaultGstRate: number;
      nextVoucherNo: number;
      entryTypes: string[];
      processTypes?: string[];
      defaultProcessType?: string;
      mills: string[];
      millParties?: Array<{
        name: string;
        gstNumber?: string | null;
        panNumber?: string | null;
        suggestedTdsPercent?: number | null;
      }>;
      states: string[];
    }>('/mill-receipts/meta');
  },
  calculate: async (body: Record<string, unknown>) => {
    return request<{ totals: Record<string, number | string> }>('/mill-receipts/calculate', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  getPendingDispatches: async (millName: string) => {
    return request<{ entries: MillPendingDispatch[] }>(
      `/mill-receipts/pending-dispatches?millName=${encodeURIComponent(millName)}`
    );
  },
  getNextRecCard: async () => {
    return request<{ nextRecCard: number }>('/mill-receipts/next-rec-card');
  },
  getAvailableTakas: async (dispatchId: string, excludeReceiptId?: string) => {
    const query = excludeReceiptId ? `?excludeReceiptId=${encodeURIComponent(excludeReceiptId)}` : '';
    return request<{
      dispatch: MillPendingDispatch;
      availableRows: MillReceiptTakaRow[];
      receivedSrNos: number[];
      receivedMts: number;
    }>(`/mill-receipts/pending-dispatches/${dispatchId}/available-takas${query}`);
  },
  getAll: async () => {
    return request<{ entries: MillReceipt[] }>('/mill-receipts');
  },
  getById: async (id: string) => {
    return request<{ entry: MillReceipt; lines?: MillReceipt[] }>(`/mill-receipts/${id}`);
  },
  getReport: async (params?: {
    filter?: string;
    millName?: string;
    fromDate?: string;
    toDate?: string;
  }) => {
    const query = new URLSearchParams();
    if (params?.filter) query.set('filter', params.filter);
    if (params?.millName) query.set('millName', params.millName);
    if (params?.fromDate) query.set('fromDate', params.fromDate);
    if (params?.toDate) query.set('toDate', params.toDate);
    const qs = query.toString();
    return request<{
      filter: string;
      companyName: string;
      millName?: string | null;
      fromDate?: string | null;
      toDate?: string | null;
      reportDate: string;
      rows: Array<Record<string, unknown>>;
      groups: Array<{
        key: string;
        label: string;
        rows: Array<Record<string, unknown>>;
        totals: Record<string, number>;
      }>;
      totals: Record<string, number>;
    }>(`/mill-receipts/report${qs ? `?${qs}` : ''}`);
  },
  create: async (body: Record<string, unknown>) => {
    return request<{ entry: MillReceipt }>('/mill-receipts', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  update: async (id: string, body: Record<string, unknown>) => {
    return request<{ entry: MillReceipt }>(`/mill-receipts/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body)
    });
  },
  delete: async (id: string) => request<{ success: boolean }>(`/mill-receipts/${id}`, { method: 'DELETE' }),
  saveBatch: async (body: Record<string, unknown>) => {
    return request<{ entries: MillReceipt[]; voucherNo: number }>('/mill-receipts/batch', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  }
};

export const cuttingCostsApi = {
  lookup: async (cutCard: string, asOf?: string) => {
    const query = new URLSearchParams({ cutCard });
    if (asOf) query.set('asOf', asOf);
    return request<{ source: CuttingCostSource; saved: CuttingCard | null }>(
      `/cutting-costs/lookup?${query.toString()}`
    );
  },
  list: async () => {
    return request<{ entries: CuttingCard[] }>('/cutting-costs');
  },
  getById: async (id: string) => {
    return request<{ entry: CuttingCard }>(`/cutting-costs/${id}`);
  },
  save: async (body: {
    id?: string;
    cutCardNo: string;
    entryDate: string;
    freshSarees: number;
    secondSarees?: number;
    interestRate?: number;
  }) => {
    return request<{ entry: CuttingCard }>('/cutting-costs', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  }
};

export const workDespatchesApi = {
  getMeta: async () => {
    return request<{
      companyName: string;
      businessState?: string | null;
      nextChallanNo: number;
      nextSrNo: number;
      nextByType?: Record<string, number>;
      transactionTypes: string[];
      workTypes: string[];
      units: string[];
      defaultCut: number;
      parties: Array<{
        name: string;
        gstNumber?: string | null;
        state?: string | null;
        brokerName?: string | null;
        suggestedTdsPercent?: number | null;
      }>;
    }>('/work-despatches/meta');
  },
  getById: async (id: string) => {
    return request<{ entry: import('../types').WorkDespatch; pending?: import('../types').WorkPendingDespatch }>(
      `/work-despatches/${id}`
    );
  },
  getPending: async (partyName?: string) => {
    const qs = partyName ? `?partyName=${encodeURIComponent(partyName)}` : '';
    return request<{ entries: import('../types').WorkPendingDespatch[] }>(`/work-despatches/pending${qs}`);
  },
  getReport: async (params?: { fromDate?: string; toDate?: string; partyName?: string }) => {
    const query = new URLSearchParams();
    if (params?.fromDate) query.set('fromDate', params.fromDate);
    if (params?.toDate) query.set('toDate', params.toDate);
    if (params?.partyName) query.set('partyName', params.partyName);
    const qs = query.toString();
    return request<{
      companyName: string;
      fromDate?: string | null;
      toDate?: string | null;
      reportDate: string;
      rows: Array<Record<string, unknown>>;
      totals: { desPcs: number; desMts: number; pendingPcs: number; pendingMts: number };
    }>(`/work-despatches/report${qs ? `?${qs}` : ''}`);
  },
  create: async (body: Record<string, unknown>) => {
    return request<{ entry: import('../types').WorkDespatch }>('/work-despatches', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  update: async (id: string, body: Record<string, unknown>) => {
    return request<{ entry: import('../types').WorkDespatch }>(`/work-despatches/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body)
    });
  },
  delete: async (id: string) => request<{ success: boolean }>(`/work-despatches/${id}`, { method: 'DELETE' })
};

export const workReceiptsApi = {
  getMeta: async () => {
    return request<{
      companyName: string;
      businessState?: string | null;
      companyGstRate: number;
      companyHsnCode?: string | null;
      /** GST % and HSN per receipt series, from the Transaction Types master. */
      gstDefaultsByType?: Record<string, { gstRate: number; hsnCode: string; itcEligibility: string | null }>;
      nextVoucherNo: number;
      nextByType?: Record<string, number>;
      transactionTypes: string[];
      states: string[];
      parties?: Array<{
        name: string;
        gstNumber?: string | null;
        state?: string | null;
        brokerName?: string | null;
        suggestedTdsPercent?: number | null;
      }>;
      linkBehaviourByType?: Record<string, import('../types').LinkBehaviour>;
    }>('/work-receipts/meta');
  },
  getById: async (id: string) => {
    return request<{
      entry: import('../types').WorkReceipt;
      sources?: import('../types').LinkedSourceDocument[];
    }>(`/work-receipts/${id}`);
  },
  /** Pending source documents this receipt may be raised against (PREVIOUS LINK). */
  getPendingSources: async (params: { transactionType: string; partyName?: string; excludeId?: string }) => {
    const qs = new URLSearchParams();
    qs.set('transactionType', params.transactionType);
    if (params.partyName) qs.set('partyName', params.partyName);
    if (params.excludeId) qs.set('excludeId', params.excludeId);
    return request<{
      sources: import('../types').LinkedSourceDocument[];
      sourceSeries: string[];
      fromMaster: boolean;
      behaviour: import('../types').LinkBehaviour;
    }>(`/work-receipts/pending-sources?${qs.toString()}`);
  },
  /** Builds receipt lines from the picked challans, each tagged with its source. */
  seedFromSources: async (body: { transactionType: string; sourceDespatchIds: string[]; excludeId?: string }) => {
    return request<{
      sources: import('../types').LinkedSourceDocument[];
      lineItems: import('../types').WorkLineItem[];
    }>('/work-receipts/seed-from-sources', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  calculate: async (body: Record<string, unknown>) => {
    return request<{ totals: Record<string, number | string>; lineItems?: import('../types').WorkLineItem[] }>('/work-receipts/calculate', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  getReport: async (params?: { fromDate?: string; toDate?: string; partyName?: string }) => {
    const query = new URLSearchParams();
    if (params?.fromDate) query.set('fromDate', params.fromDate);
    if (params?.toDate) query.set('toDate', params.toDate);
    if (params?.partyName) query.set('partyName', params.partyName);
    const qs = query.toString();
    return request<{
      companyName: string;
      rows: Array<Record<string, unknown>>;
      totals: {
        recPcs: number;
        recMts: number;
        plain?: number;
        sec?: number;
        lost?: number;
        lace?: number;
        fresh?: number;
        amount?: number;
        taxableAmount: number;
        invoiceValue: number;
        tdsAmount?: number;
        netAfterTds?: number;
      };
    }>(`/work-receipts/report${qs ? `?${qs}` : ''}`);
  },
  create: async (body: Record<string, unknown>) => {
    return request<{ entry: import('../types').WorkReceipt }>('/work-receipts', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  update: async (id: string, body: Record<string, unknown>) => {
    return request<{ entry: import('../types').WorkReceipt }>(`/work-receipts/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body)
    });
  },
  delete: async (id: string) => request<{ success: boolean }>(`/work-receipts/${id}`, { method: 'DELETE' })
};

// Billing API
export const billingApi = {
  getPlans: async () => {
    return request<{ plans: Array<{ id: string; name: string; price: number; currency: string; interval: string }> }>('/billing/plans');
  },
  getStatus: async () => {
    return request<{ subscription: any }>('/billing/status');
  },
  createRazorpaySubscription: async (plan: 'monthly' | 'annual') => {
    return request<{ subscriptionId: string; razorpayKeyId: string; plan: string; customerId: string; email: string }>(
      '/billing/razorpay/subscription',
      {
        method: 'POST',
        body: JSON.stringify({ plan })
      }
    );
  },
  cancelRazorpaySubscription: async () => {
    return request<{ subscription: any }>('/billing/razorpay/subscription/cancel', {
      method: 'POST'
    });
  },
  verifyGooglePlaySubscription: async (productId: string, purchaseToken: string) => {
    return request<{ subscription: any }>('/billing/google-play/subscription/verify', {
      method: 'POST',
      body: JSON.stringify({ productId, purchaseToken })
    });
  },
  getInvoices: async () => {
    return request<{ invoices: SubscriptionInvoice[] }>('/billing/invoices');
  },
  syncInvoices: async () => {
    return request<{ invoice: SubscriptionInvoice | null; invoices: SubscriptionInvoice[] }>('/billing/invoices/sync', {
      method: 'POST'
    });
  },
  downloadInvoice: async (invoiceId: string, invoiceNumber: string) => {
    const token = localStorage.getItem('auth_token');
    const response = await fetch(`${API_BASE_URL}/billing/invoices/${invoiceId}/download`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {}
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: response.statusText }));
      throw new ApiError(response.status, error.error || error.message || 'Download failed');
    }

    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${invoiceNumber}.html`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }
};

export const commissionsApi = {
  defaultPercent: async (params: { party?: string; broker?: string }) => {
    const query = new URLSearchParams();
    if (params.party) query.set('party', params.party);
    if (params.broker) query.set('broker', params.broker);
    const qs = query.toString();
    return request<{ commissionPercent: number | null; source: string | null }>(`/commissions/default-percent${qs ? `?${qs}` : ''}`);
  },
  sources: async (broker: string, excludeBillId?: string) => {
    const query = new URLSearchParams();
    query.set('broker', broker);
    if (excludeBillId) query.set('excludeBillId', excludeBillId);
    return request<{ rows: CommissionSourceRow[] }>(`/commissions/sources?${query.toString()}`);
  },
  get: async (id: string) => request<{ bill: CommissionBill }>(`/commissions/${id}`),
  create: async (body: Record<string, unknown>) => request<{ bill: CommissionBill }>('/commissions', { method: 'POST', body: JSON.stringify(body) }),
  update: async (id: string, body: Record<string, unknown>) => request<{ bill: CommissionBill }>(`/commissions/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  delete: async (id: string) => request<{ success: boolean }>(`/commissions/${id}`, { method: 'DELETE' }),
  report: async (params?: { fromDate?: string; toDate?: string; broker?: string }) => {
    const query = new URLSearchParams();
    if (params?.fromDate) query.set('fromDate', params.fromDate);
    if (params?.toDate) query.set('toDate', params.toDate);
    if (params?.broker) query.set('broker', params.broker);
    const qs = query.toString();
    return request<{ rows: CommissionBill[]; totals: Record<string, number> }>(`/commissions/report${qs ? `?${qs}` : ''}`);
  }
};

export interface CommissionSourceRow {
  key: string;
  bankEntryId: string;
  billId: string;
  billNumber: string;
  billDate?: string | null;
  partyName: string;
  brokerName: string;
  taxableAmount: number;
  receivedAmount: number;
  commissionPercent: number;
  commissionAmount: number;
  voucherNumber?: string;
}

export interface CommissionBill {
  id: string;
  transactionType?: string;
  typeBillNumber?: number | null;
  billNumber?: string | null;
  billDate?: string | null;
  partyName: string;
  purchaseAccount?: string | null;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalTaxAmount: number;
  grandTotal: number;
  invoiceValue?: number | null;
  tdsPercent?: number | null;
  tdsAmount?: number | null;
  netPayable?: number | null;
  interstate?: boolean;
  remarks?: string | null;
  sources: CommissionSourceRow[];
  editPath?: string;
  billNos?: string;
  accountGroup?: string | null;
  receivedAmount?: number;
  commissionPercent?: number | null;
  commissionAmount?: number;
  paidAmount?: number;
  paymentStatus?: string;
}

export interface StockFlowMeta {
  suppliers: string[];
  brokers: string[];
  qualities: string[];
  khatas: string[];
  dyers: string[];
  programs: string[];
  stitchers: string[];
  nextReceiptNo: number;
  nextDyeingNo: number;
  nextJobNo: number;
  nextJobReceiptNo: number;
  nextStitchNo: number;
  nextStitchReceiptNo: number;
  photographers: string[];
  packingTypes: string[];
  nextPhotoSendNo: number;
  nextPhotoReceiptNo: number;
  nextPackingNo: number;
  weavers: string[];
  mills: string[];
  cutters: string[];
  nextGreyNo: number;
  nextMillNo: number;
  nextCuttingNo: number;
}

const json = (body: unknown) => JSON.stringify(body);

/** Lists of the stock flow show only the flow chosen on screen (suit, saree resale or saree mill). */
const ofFlow = (path: string) => `${path}${path.includes('?') ? '&' : '?'}kind=${currentFlowKind()}`;

export const stockFlowApi = {
  meta: () => request<StockFlowMeta>('/stock-flow/meta'),
  shareInfo: () =>
    request<{ company: { name: string; address: string; phone: string; gstin: string }; phones: Record<string, string> }>('/stock-flow/share-info'),
  uploadPhoto: (image: string) =>
    request<{ photo: FlowPhoto }>('/stock-flow/photos', { method: 'POST', body: json({ image }) }),

  purchases: (pendingOnly = false) =>
    request<{ rows: FlowPurchaseRow[] }>(ofFlow(`/stock-flow/purchases${pendingOnly ? '?pending=1' : ''}`)),
  purchase: (id: string, receiptId?: string) =>
    request<{ purchase: FlowPurchase }>(`/stock-flow/purchases/${id}${receiptId ? `?receiptId=${encodeURIComponent(receiptId)}` : ''}`),
  savePurchase: (id: string | null, body: Record<string, unknown>) =>
    request<{ purchase: FlowPurchase }>(id ? `/stock-flow/purchases/${id}` : '/stock-flow/purchases', {
      method: id ? 'PUT' : 'POST',
      body: json({ flowKind: currentFlowKind(), ...body })
    }),
  deletePurchase: (id: string) => request<{ success: boolean }>(`/stock-flow/purchases/${id}`, { method: 'DELETE' }),

  receipts: (filter?: 'forDyeing' | 'forJob') =>
    request<{ rows: FlowReceiptRow[] }>(ofFlow(`/stock-flow/receipts${filter ? `?${filter}=1` : ''}`)),
  receipt: (id: string, exclude?: { dyeingId?: string; jobWorkId?: string }) => {
    const query = new URLSearchParams();
    if (exclude?.dyeingId) query.set('dyeingId', exclude.dyeingId);
    if (exclude?.jobWorkId) query.set('jobWorkId', exclude.jobWorkId);
    const qs = query.toString();
    return request<{ receipt: FlowReceipt }>(`/stock-flow/receipts/${id}${qs ? `?${qs}` : ''}`);
  },
  saveReceipt: (id: string | null, body: Record<string, unknown>) =>
    request<{ receipt: { id: string; receiptNo: number } }>(id ? `/stock-flow/receipts/${id}` : '/stock-flow/receipts', {
      method: id ? 'PUT' : 'POST',
      body: json(body)
    }),
  deleteReceipt: (id: string) => request<{ success: boolean }>(`/stock-flow/receipts/${id}`, { method: 'DELETE' }),

  dyeings: (forJob = false) =>
    request<{ rows: FlowDyeingRow[] }>(`/stock-flow/dyeings${forJob ? '?forJob=1' : ''}`),
  dyeing: (id: string, jobWorkId?: string) =>
    request<{ dyeing: FlowDyeing }>(`/stock-flow/dyeings/${id}${jobWorkId ? `?jobWorkId=${encodeURIComponent(jobWorkId)}` : ''}`),
  saveDyeing: (id: string | null, body: Record<string, unknown>) =>
    request<{ dyeing: { id: string; dyeingNo: number } }>(id ? `/stock-flow/dyeings/${id}` : '/stock-flow/dyeings', {
      method: id ? 'PUT' : 'POST',
      body: json(body)
    }),
  deleteDyeing: (id: string) => request<{ success: boolean }>(`/stock-flow/dyeings/${id}`, { method: 'DELETE' }),

  jobWorks: (forReceipt = false) =>
    request<{ rows: FlowJobWorkRow[] }>(ofFlow(`/stock-flow/job-works${forReceipt ? '?forReceipt=1' : ''}`)),
  jobSource: (params: { receiptId?: string; dyeingId?: string; jobWorkId?: string }) => {
    const query = new URLSearchParams();
    if (params.receiptId) query.set('receiptId', params.receiptId);
    if (params.dyeingId) query.set('dyeingId', params.dyeingId);
    if (params.jobWorkId) query.set('jobWorkId', params.jobWorkId);
    return request<{ source: JobSource }>(`/stock-flow/job-works/source?${query.toString()}`);
  },
  jobWork: (id: string) => request<{ jobWork: FlowJobWork }>(`/stock-flow/job-works/${id}`),
  saveJobWork: (id: string | null, body: Record<string, unknown>) =>
    request<{ jobWork: { id: string; jobNo: number } }>(id ? `/stock-flow/job-works/${id}` : '/stock-flow/job-works', {
      method: id ? 'PUT' : 'POST',
      body: json(body)
    }),
  deleteJobWork: (id: string) => request<{ success: boolean }>(`/stock-flow/job-works/${id}`, { method: 'DELETE' }),

  jobReceipts: () => request<{ rows: FlowJobReceiptRow[] }>(ofFlow('/stock-flow/job-receipts')),
  jobReceiptSource: (jobWorkId: string, jobReceiptId?: string) =>
    request<{ source: JobReceiptSource }>(
      `/stock-flow/job-receipts/source?jobWorkId=${encodeURIComponent(jobWorkId)}${jobReceiptId ? `&jobReceiptId=${encodeURIComponent(jobReceiptId)}` : ''}`
    ),
  jobReceipt: (id: string) => request<{ jobReceipt: FlowJobReceipt }>(`/stock-flow/job-receipts/${id}`),
  saveJobReceipt: (id: string | null, body: Record<string, unknown>) =>
    request<{ jobReceipt: { id: string; jobReceiptNo: number } }>(id ? `/stock-flow/job-receipts/${id}` : '/stock-flow/job-receipts', {
      method: id ? 'PUT' : 'POST',
      body: json(body)
    }),
  deleteJobReceipt: (id: string) => request<{ success: boolean }>(`/stock-flow/job-receipts/${id}`, { method: 'DELETE' }),

  designStock: (stitchingId?: string) =>
    request<{ rows: DesignStockRow[] }>(`/stock-flow/design-stock${stitchingId ? `?stitchingId=${encodeURIComponent(stitchingId)}` : ''}`),

  stitchings: (forReceipt = false) =>
    request<{ rows: FlowStitchingRow[] }>(`/stock-flow/stitchings${forReceipt ? '?forReceipt=1' : ''}`),
  stitching: (id: string, stitchReceiptId?: string) =>
    request<{ stitching: FlowStitching }>(`/stock-flow/stitchings/${id}${stitchReceiptId ? `?stitchReceiptId=${encodeURIComponent(stitchReceiptId)}` : ''}`),
  saveStitching: (id: string | null, body: Record<string, unknown>) =>
    request<{ stitching: { id: string; stitchNo: number } }>(id ? `/stock-flow/stitchings/${id}` : '/stock-flow/stitchings', {
      method: id ? 'PUT' : 'POST',
      body: json(body)
    }),
  deleteStitching: (id: string) => request<{ success: boolean }>(`/stock-flow/stitchings/${id}`, { method: 'DELETE' }),

  stitchReceipts: () => request<{ rows: FlowStitchReceiptRow[] }>('/stock-flow/stitch-receipts'),
  stitchReceipt: (id: string) => request<{ stitchReceipt: FlowStitchReceipt }>(`/stock-flow/stitch-receipts/${id}`),
  saveStitchReceipt: (id: string | null, body: Record<string, unknown>) =>
    request<{ stitchReceipt: { id: string; stitchReceiptNo: number } }>(id ? `/stock-flow/stitch-receipts/${id}` : '/stock-flow/stitch-receipts', {
      method: id ? 'PUT' : 'POST',
      body: json(body)
    }),
  markStitchExported: (id: string, lineId: string) =>
    request<{ success: boolean }>(`/stock-flow/stitch-receipts/${id}/exported`, { method: 'POST', body: json({ lineId }) }),
  deleteStitchReceipt: (id: string) => request<{ success: boolean }>(`/stock-flow/stitch-receipts/${id}`, { method: 'DELETE' }),

  readyDesigns: () => request<{ rows: ReadyUnit[] }>(ofFlow('/stock-flow/ready-designs')),
  photoSends: (forReceipt = false) =>
    request<{ rows: FlowPhotoSendRow[] }>(ofFlow(`/stock-flow/photo-sends${forReceipt ? '?forReceipt=1' : ''}`)),
  photoSend: (id: string) => request<{ photoSend: FlowPhotoSend }>(`/stock-flow/photo-sends/${id}`),
  savePhotoSend: (id: string | null, body: Record<string, unknown>) =>
    request<{ photoSend: { id: string; sendNo: number } }>(id ? `/stock-flow/photo-sends/${id}` : '/stock-flow/photo-sends', {
      method: id ? 'PUT' : 'POST',
      body: json(body)
    }),
  deletePhotoSend: (id: string) => request<{ success: boolean }>(`/stock-flow/photo-sends/${id}`, { method: 'DELETE' }),

  photoReceipts: () => request<{ rows: FlowPhotoReceiptRow[] }>(ofFlow('/stock-flow/photo-receipts')),
  photoSource: (photoSendId: string, photoReceiptId?: string) =>
    request<{ source: PhotoSource }>(
      `/stock-flow/photo-receipts/source?photoSendId=${encodeURIComponent(photoSendId)}${photoReceiptId ? `&photoReceiptId=${encodeURIComponent(photoReceiptId)}` : ''}`
    ),
  photoReceipt: (id: string) => request<{ photoReceipt: FlowPhotoReceipt }>(`/stock-flow/photo-receipts/${id}`),
  savePhotoReceipt: (id: string | null, body: Record<string, unknown>) =>
    request<{ photoReceipt: { id: string; photoReceiptNo: number } }>(id ? `/stock-flow/photo-receipts/${id}` : '/stock-flow/photo-receipts', {
      method: id ? 'PUT' : 'POST',
      body: json(body)
    }),
  deletePhotoReceipt: (id: string) => request<{ success: boolean }>(`/stock-flow/photo-receipts/${id}`, { method: 'DELETE' }),

  packingStock: () => request<{ rows: ReadyUnit[] }>(ofFlow('/stock-flow/packing-stock')),
  packings: () => request<{ rows: FlowPackingRow[] }>(ofFlow('/stock-flow/packings')),
  packing: (id: string) => request<{ packing: FlowPacking }>(`/stock-flow/packings/${id}`),
  savePacking: (id: string | null, body: Record<string, unknown>) =>
    request<{ packing: { id: string; packingNo: number } }>(id ? `/stock-flow/packings/${id}` : '/stock-flow/packings', {
      method: id ? 'PUT' : 'POST',
      body: json(body)
    }),
  deletePacking: (id: string) => request<{ success: boolean }>(`/stock-flow/packings/${id}`, { method: 'DELETE' }),

  saveBottomCost: (body: { purchaseId: string; designName: string; costPerPc: number }) =>
    request<{ bottomCost: { purchaseId: string; designName: string; costPerPc: number } | null }>('/stock-flow/bottom-costs', {
      method: 'PUT',
      body: json(body)
    }),
  report: <T,>(key: string) => request<T>(ofFlow(`/stock-flow/reports/${key}`)),

  greyPurchases: (pendingOnly = false) =>
    request<{ rows: FlowGreyPurchaseRow[] }>(ofFlow(`/stock-flow/grey-purchases${pendingOnly ? '?pending=1' : ''}`)),
  greyPurchase: (id: string, millReceiptId?: string) =>
    request<{ grey: FlowGreyPurchase }>(`/stock-flow/grey-purchases/${id}${millReceiptId ? `?millReceiptId=${encodeURIComponent(millReceiptId)}` : ''}`),
  saveGreyPurchase: (id: string | null, body: Record<string, unknown>) =>
    request<{ grey: { id: string; greyNo: number } }>(id ? `/stock-flow/grey-purchases/${id}` : '/stock-flow/grey-purchases', {
      method: id ? 'PUT' : 'POST',
      body: json({ flowKind: currentFlowKind(), ...body })
    }),
  deleteGreyPurchase: (id: string) => request<{ success: boolean }>(`/stock-flow/grey-purchases/${id}`, { method: 'DELETE' }),

  millReceipts: (forCutting = false) =>
    request<{ rows: FlowMillReceiptRow[] }>(ofFlow(`/stock-flow/mill-receipts${forCutting ? '?forCutting=1' : ''}`)),
  millReceipt: (id: string, cuttingId?: string) =>
    request<{ mill: FlowMillReceipt }>(`/stock-flow/mill-receipts/${id}${cuttingId ? `?cuttingId=${encodeURIComponent(cuttingId)}` : ''}`),
  saveMillReceipt: (id: string | null, body: Record<string, unknown>) =>
    request<{ mill: { id: string; millNo: number } }>(id ? `/stock-flow/mill-receipts/${id}` : '/stock-flow/mill-receipts', {
      method: id ? 'PUT' : 'POST',
      body: json(body)
    }),
  deleteMillReceipt: (id: string) => request<{ success: boolean }>(`/stock-flow/mill-receipts/${id}`, { method: 'DELETE' }),

  cuttings: () => request<{ rows: FlowCuttingRow[] }>(ofFlow('/stock-flow/cuttings')),
  cutting: (id: string) => request<{ cutting: FlowCutting }>(`/stock-flow/cuttings/${id}`),
  saveCutting: (id: string | null, body: Record<string, unknown>) =>
    request<{ cutting: { id: string; cuttingNo: number } }>(id ? `/stock-flow/cuttings/${id}` : '/stock-flow/cuttings', {
      method: id ? 'PUT' : 'POST',
      body: json(body)
    }),
  deleteCutting: (id: string) => request<{ success: boolean }>(`/stock-flow/cuttings/${id}`, { method: 'DELETE' })
};

export interface SubscriptionInvoice {
  id: string;
  invoiceNumber: string;
  firmName?: string | null;
  plan: string;
  planName: string;
  amount: number;
  currency: string;
  billingPeriodStart?: string | null;
  billingPeriodEnd?: string | null;
  paymentSource: string;
  paidAt: string;
  createdAt: string;
}

export const printApi = {
  series: () => request<{
    series: Array<{
      series: string;
      seriesCode: string;
      billingForm: string | null;
      gstDocumentType: string | null;
      billSuffix: string | null;
      kind: string;
      title: string;
    }>;
  }>('/print/series'),
  range: (query: { series: string; from: string; to: string; year?: string }) => {
    const params = new URLSearchParams({
      series: query.series,
      from: query.from,
      to: query.to,
      ...(query.year ? { year: query.year } : {})
    });
    return request<{
      series: string;
      from: number;
      to: number;
      year: string;
      rows: Array<{ id: string; printedNo: string; date: string; partyName: string; amount: number; editPath: string }>;
      missing: number[];
    }>(`/print/range?${params.toString()}`);
  },
  documents: (query: { series: string; from: string; to: string; year?: string; ids?: string[] }) => {
    const params = new URLSearchParams({
      series: query.series,
      from: query.from,
      to: query.to,
      ...(query.year ? { year: query.year } : {}),
      ...(query.ids?.length ? { ids: query.ids.join(',') } : {})
    });
    return request<{ documents: any[]; company: Record<string, string> }>(`/print/documents?${params.toString()}`);
  }
};

export { ApiError };

