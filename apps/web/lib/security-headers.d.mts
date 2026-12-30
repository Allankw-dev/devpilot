export interface SecurityHeaderOptions {
  isProd: boolean;
  apiUrl?: string;
  supabaseUrl?: string;
  paddle?: boolean;
  sentryDsn?: string;
}

export interface HeaderEntry {
  key: string;
  value: string;
}

export const PADDLE_SCRIPT_ORIGIN: string;
export const PADDLE_FRAME_ORIGINS: string[];
export const PADDLE_CONNECT_ORIGIN: string;
export function contentSecurityPolicy(options: SecurityHeaderOptions): string;
export function securityHeaders(options: SecurityHeaderOptions): HeaderEntry[];
