import type { FairReplyCase } from '../../src/case/types';

/**
 * A small stand-in for the Jira REST calls Fair Reply makes.
 * The search understands only the JQL this app writes, and fails loudly on anything else.
 * An issue matches `fairReplyState = "x"` only when its stored case carries that index field,
 * which is how a case saved before the register index existed stays out of the search.
 */
export interface FakeIssue {
  key: string;
  summary: string;
  description?: string;
  created?: string;
  /** Jira status category key. `done` is a resolved or closed work item. */
  statusCategory?: 'new' | 'indeterminate' | 'done';
  labels?: string[];
  property?: FairReplyCase | null;
  comments?: Array<{ body: string; public?: boolean; author?: 'agent' | 'customer' }>;
  /** False while search has not caught up with a create. A direct read still finds the issue. */
  searchable?: boolean;
}

type Response = { status: number; ok: boolean; json: () => Promise<unknown> };

function http(status: number, body: unknown = {}): Response {
  return { status, ok: status >= 200 && status < 300, json: async () => body };
}

function projectOf(key: string): string {
  return key.slice(0, key.lastIndexOf('-'));
}

function numberOf(key: string): number {
  return Number(key.slice(key.lastIndexOf('-') + 1));
}

export class FakeJira {
  readonly issues = new Map<string, FakeIssue>();
  /** Project key to project type. A project not listed here is a service project. */
  readonly projectTypes = new Map<string, string>();
  readonly searches: string[] = [];
  readonly created: string[] = [];
  readonly propertyWrites: string[] = [];
  readonly internalNotes: string[] = [];
  /** Set to an error status to make every search fail. */
  searchStatus = 200;
  /** False leaves newly created issues out of search, as an index that has not caught up would. */
  indexNewIssues = true;
  /** Work items the person behind the call cannot browse. A user search leaves them out. */
  readonly hiddenFromCaller = new Set<string>();
  /** Work items the person can see but not edit. */
  readonly callerCannotEdit = new Set<string>();
  /** Work items the person can see but not comment on. */
  readonly callerCannotComment = new Set<string>();
  callerCanCreateIssues = true;
  /** How acting as the person behaves: normally, throwing as Forge does without user consent, or with an error status. */
  callerAuth: 'ok' | 'throws' | number = 'ok';
  /** Status of the app-side bulk permission check. */
  bulkCheckStatus = 200;
  /** Account ids the app-side bulk permission check was asked about. */
  readonly bulkChecks: Array<string | undefined> = [];
  private readonly ids = new Map<string, number>();

  idOf(key: string): number {
    if (!this.ids.has(key)) this.ids.set(key, 10_001 + this.ids.size);
    return this.ids.get(key) as number;
  }

  private keyOfId(id: number): string | undefined {
    for (const [key, value] of this.ids) if (value === id) return key;
    return undefined;
  }

  private callerHas(key: string, permission: string): boolean {
    if (!this.issues.has(key) || this.hiddenFromCaller.has(key)) return false;
    if (permission === 'EDIT_ISSUES') return !this.callerCannotEdit.has(key);
    if (permission === 'ADD_COMMENTS') return !this.callerCannotComment.has(key);
    return permission === 'BROWSE_PROJECTS';
  }

  /** The same Jira, called as the person behind the request (`asUser`). */
  readonly userRequestJira = async (url: string, init?: { method?: string; body?: string }): Promise<Response> => {
    if (this.callerAuth === 'throws') throw new Error('NEEDS_AUTHENTICATION_ERR');
    if (typeof this.callerAuth === 'number') return http(this.callerAuth);
    const path = decodeURIComponent(String(url));
    if (path.includes('/rest/api/3/mypermissions')) {
      const params = new URLSearchParams(path.split('?')[1] ?? '');
      const wanted = (params.get('permissions') ?? '').split(',').filter(Boolean);
      const issueKey = params.get('issueKey');
      if (issueKey) {
        if (!this.issues.has(issueKey)) return http(404);
        return http(200, { permissions: Object.fromEntries(wanted.map((p) => [p, { havePermission: this.callerHas(issueKey, p) }])) });
      }
      return http(200, { permissions: Object.fromEntries(wanted.map((p) => [p, { havePermission: p === 'CREATE_ISSUES' ? this.callerCanCreateIssues : true }])) });
    }
    if (path.includes('/search/jql')) {
      const response = await this.requestJira(url, init);
      if (!response.ok) return response;
      const body = (await response.json()) as { issues: Array<{ key: string }> };
      return http(200, { ...body, issues: body.issues.filter((issue) => !this.hiddenFromCaller.has(issue.key)) });
    }
    return this.requestJira(url, init);
  };
  issueTypes = [{ id: '10001', name: 'Service Request', subtask: false }];

  add(...issues: FakeIssue[]): this {
    for (const issue of issues) this.issues.set(issue.key, issue);
    return this;
  }

  projectType(projectKey: string): string {
    return this.projectTypes.get(projectKey) ?? 'service_desk';
  }

  search(jql: string): FakeIssue[] {
    const [where = '', order = ''] = jql.split(' ORDER BY ');
    let rest = ` ${where} `;
    const take = (pattern: RegExp): string[] => {
      const found = [...rest.matchAll(pattern)].map((match) => match[1] ?? match[0]);
      rest = rest.replace(pattern, ' ');
      return found;
    };
    const serviceOnly = take(/projectType = service_desk/g).length > 0;
    const project = take(/project = "([A-Z][A-Z0-9]+)"/g)[0] ?? null;
    const states = take(/fairReplyState = "([a-z-]+)"/g);
    const unresolvedOnly = take(/statusCategory != Done/g).length > 0;
    const label = take(/labels = "([a-z-]+)"/g)[0] ?? null;
    const leftover = rest.replace(/\b(?:AND|OR)\b|[()\s]/g, '');
    if (leftover) throw new Error(`The fake Jira does not understand this JQL: ${jql}`);

    const matched = [...this.issues.values()].filter((issue) => {
      if (issue.searchable === false) return false;
      if (project && projectOf(issue.key) !== project) return false;
      if (serviceOnly && this.projectType(projectOf(issue.key)) !== 'service_desk') return false;
      if (states.length > 0 && !states.includes(issue.property?.fairReplyState ?? '')) return false;
      if (unresolvedOnly && issue.statusCategory === 'done') return false;
      if (label && !(issue.labels ?? []).includes(label)) return false;
      return true;
    });
    if (order.startsWith('fairReplyDeadline')) {
      const due = (issue: FakeIssue) => issue.property?.fairReplyDeadline ?? '9999';
      matched.sort((left, right) => due(left).localeCompare(due(right)) || numberOf(left.key) - numberOf(right.key));
    } else {
      matched.sort((left, right) => numberOf(left.key) - numberOf(right.key));
    }
    return matched;
  }

  readonly requestJira = async (url: string, init?: { method?: string; body?: string }): Promise<Response> => {
    const method = init?.method ?? 'GET';
    const path = String(url);
    if (path.includes('/rest/api/3/permissions/check')) {
      const body = JSON.parse(init?.body ?? '{}') as { accountId?: string; projectPermissions?: Array<{ issues?: number[]; projects?: number[]; permissions?: string[] }> };
      this.bulkChecks.push(body.accountId);
      if (this.bulkCheckStatus !== 200) return http(this.bulkCheckStatus);
      const entry = body.projectPermissions?.[0] ?? {};
      return http(200, {
        projectPermissions: (entry.permissions ?? []).map((permission) => ({
          permission,
          issues: (entry.issues ?? []).filter((id) => {
            const key = this.keyOfId(id);
            return key !== undefined && this.callerHas(key, permission);
          }),
          projects: permission === 'CREATE_ISSUES' && this.callerCanCreateIssues ? (entry.projects ?? []) : [],
        })),
      });
    }
    if (path.includes('/search/jql')) {
      const body = JSON.parse(init?.body ?? '{}') as { jql?: string; maxResults?: number; properties?: string[] };
      this.searches.push(body.jql ?? '');
      if (this.searchStatus !== 200) return http(this.searchStatus, { errorMessages: ['search failed'] });
      const matched = this.search(body.jql ?? '');
      const page = matched.slice(0, body.maxResults ?? 50);
      const wantsCase = (body.properties ?? []).includes('fairreply.case');
      return http(200, {
        isLast: page.length === matched.length,
        issues: page.map((issue) => ({
          id: String(this.idOf(issue.key)),
          key: issue.key,
          fields: { summary: issue.summary },
          properties: wantsCase && issue.property ? { 'fairreply.case': issue.property } : {},
        })),
      });
    }
    const projectKey = path.match(/\/rest\/api\/3\/project\/([^/?]+)/)?.[1];
    if (projectKey) return http(200, { id: String(20_000 + projectKey.length), key: projectKey, projectTypeKey: this.projectType(projectKey), issueTypes: this.issueTypes });
    if (path.endsWith('/rest/api/3/issue') && method === 'POST') {
      const fields = (JSON.parse(init?.body ?? '{}') as { fields: { project: { key: string }; summary: string; description?: unknown; labels?: string[] } }).fields;
      const highest = Math.max(0, ...[...this.issues.keys()].filter((key) => projectOf(key) === fields.project.key).map(numberOf));
      const key = `${fields.project.key}-${highest + 1}`;
      this.add({ key, summary: fields.summary, description: fields.description as string | undefined, labels: fields.labels ?? [], searchable: this.indexNewIssues });
      this.created.push(key);
      return http(201, { key });
    }
    const key = path.match(/\/rest\/api\/3\/issue\/([^/?]+)/)?.[1] ?? '';
    const issue = this.issues.get(key);
    if (!issue) return http(404);
    if (path.includes('/properties/fairreply.case')) {
      if (method === 'PUT') {
        issue.property = JSON.parse(init?.body ?? '{}') as FairReplyCase;
        this.propertyWrites.push(key);
        return http(204);
      }
      return issue.property ? http(200, { value: issue.property }) : http(404);
    }
    if (path.includes('/comment')) {
      if (method === 'POST') {
        this.internalNotes.push(key);
        return http(201, {});
      }
      const comments = (issue.comments ?? []).map((comment) => ({
        body: comment.body,
        jsdPublic: comment.public !== false,
        author: { accountType: comment.author === 'customer' ? 'customer' : 'atlassian' },
      }));
      return http(200, { comments, total: comments.length });
    }
    return http(200, {
      id: String(this.idOf(issue.key)),
      key: issue.key,
      fields: {
        summary: issue.summary,
        description: issue.description ?? '',
        created: issue.created ?? '2026-11-06T09:02:00.000Z',
        labels: issue.labels ?? [],
        project: { projectTypeKey: this.projectType(projectOf(issue.key)) },
      },
    });
  };
}

/** The tagged template Forge uses to build a request path. */
export function fakeRoute(strings: TemplateStringsArray, ...values: unknown[]): string {
  return strings.reduce((sum, part, index) => sum + part + (values[index] ?? ''), '');
}
