export type Project = {
  id: string; title: string; summary: string; path: string; trackerUrl: string;
  overviewMarkdown?: string | null; teamId?: string | null; teamName?: string | null;
  revision: number; state: 'active' | 'archived'; lastReportAt?: string | null;
  canManage?: boolean; canReport?: boolean;
};
