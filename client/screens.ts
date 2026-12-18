import type { ApiRecord, NavItem, Viewer, Responses } from './contracts.js';
export interface Brand {
  display_name: string;
  member_label: string;
  default_locale?: string;
  contact?: string;
  has_logo?: boolean;
  locales?: ApiRecord[];
}
export interface Enrolment {
  fields: Array<{ id: string; label: string; required: boolean; kind: string; choices: string[] }>;
  terms: Array<{ id: string; title: string; version: number; body: string }>;
}
type Shared = { brand: Brand; t: (text: string) => string };
export type Access = Shared & {
  kind: 'auth';
  user: Viewer | null;
  mode: string;
  token: string | null;
  enrolment?: Enrolment;
};
export type Workspace = Shared & {
  kind: 'workspace';
  user: Viewer;
  view: string;
  nav: NavItem[];
  content: string | DashboardData;
};
export type Screen = Access | Workspace | { kind: 'error'; message: string };

export type DashboardData =
  | { role: 'admin'; counts: Responses['/admin/overview']; tickets: ApiRecord[] }
  | {
      role: 'member';
      widgets: string[];
      agreementsCurrent: boolean;
      asset?: { network: string; vault: string; payment: string };
      pending: number;
      unread: number;
      documents: ApiRecord[];
      news: ApiRecord[];
      compliance: ApiRecord;
    };
