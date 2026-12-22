export interface SavedLink {
  id: number | string;
  slug: string;
  original_url: string;
  clicks: number;
  created_at: string;
  delete_token: string;
  localOnly?: boolean;
}

export interface ApiErrorResponse {
  error?: string;
  fallback?: boolean;
  limitReached?: boolean;
}
