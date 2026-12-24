export interface Workspace {
  id: string;
  name: string;
  slug: string;
  icon: string;
  plan: string;
  settings: Record<string, unknown>;
  createdAt: string;
  role?: string;
  unreadNotifications?: number;
  limits?: { name: string; [key: string]: unknown };
}

export interface PageVerificationOwner {
  userId: string;
  name: string;
  email: string;
}

export interface PageVerification {
  state: "verified" | "unverified";
  verifiedAt: string | null;
  expiresAt: string | null;
  verifiedBy: string | null;
  verifiedByName: string | null;
  expired: boolean;
  owners: PageVerificationOwner[];
}

export interface PageSummary {
  id: string;
  workspaceId: string;
  parentType: string;
  parentId: string | null;
  title: string;
  icon: string | null;
  cover?: string | null;
  layout?: Record<string, unknown>;
  isLocked?: boolean;
  isArchived?: boolean;
  archivedAt?: string | null;
  archivedBy?: string | null;
  archivedByName?: string | null;
  inTrash?: boolean;
  updatedAt?: string;
  createdAt?: string;
  teamspaceId?: string | null;
  accessLevel?: string;
  isFavorite?: boolean;
  createdBy?: string | null;
  updatedBy?: string | null;
  publicSlug?: string | null;
  publicLevel?: string;
  generalAccess?: string;
  position?: string;
  trashedAt?: string | null;
  verified?: boolean;
  verificationExpiresAt?: string | null;
  verification?: PageVerification;
}

export interface RichTextSpan {
  text: string;
  annotations?: {
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    strikethrough?: boolean;
    code?: boolean;
    color?: string;
    backgroundColor?: string;
  };
  link?: { url: string } | null;
  mention?: { type: "user" | "page" | "date"; id?: string; date?: string };
}

export interface Block {
  id: string;
  pageId: string;
  parentId: string | null;
  type: string;
  content: Record<string, unknown>;
  richText: RichTextSpan[];
  position: string;
  version: number;
  syncedFromBlockId: string | null;
  children?: Block[];
}

export interface PropertyDef {
  id: string;
  name: string;
  type: string;
  config: Record<string, unknown>;
  position?: number;
}

export interface DataSource {
  id: string;
  databaseId: string;
  name: string;
  properties: PropertyDef[];
  position?: number;
}

export interface ViewConfig {
  type: string;
  name?: string;
  filters?: unknown;
  sorts?: Array<{ property: string; direction: "ascending" | "descending" }>;
  groupBy?: string | null;
  boardGroupProperty?: string;
  visibleProperties?: string[];
  calculations?: Record<string, string>;
  coverProperty?: string;
  dateProperty?: string;
  startDateProperty?: string;
  endDateProperty?: string;
  placeProperty?: string;
  chartType?: string;
  xAxis?: string;
  yAxis?: string;
  aggregate?: string;
  widgets?: Array<{
    id: string;
    type: string;
    title: string;
    property?: string;
    aggregate?: string;
  }>;
  form?: {
    fields?: string[];
    submitLabel?: string;
    successMessage?: string;
    confirmationTitle?: string;
    buttonColor?: "gray" | "blue" | "green" | "yellow" | "orange" | "red" | "purple" | "pink" | "brown";
    fieldSettings?: Record<string, { description?: string; required?: boolean; display?: "list" | "dropdown" }>;
    public?: boolean;
    description?: string;
    logic?: Array<{ when: string; equals: string; show: string }>;
  };
  [key: string]: unknown;
}

export interface ViewDef {
  id: string;
  databaseId: string;
  dataSourceId: string | null;
  name: string;
  type: string;
  config: ViewConfig;
  isDefault?: boolean;
}

export interface DatabaseBundle {
  database: {
    id: string;
    workspaceId: string;
    pageId: string | null;
    name: string;
    description: string;
    archivedAt?: string | null;
    taskConfig?: { statusProperty: string; assigneeProperty: string; dueProperty: string } | null;
    sprintConfig?: {
      durationWeeks: number;
      startWeekday: number;
      incompleteAction: string;
      sprintDatabaseId: string;
      sprintDataSourceId: string;
      relationProperty: string;
    } | null;
  };
  dataSources: DataSource[];
  views: ViewDef[];
}

export interface RecordRow {
  id: string;
  pageId: string | null;
  pageIcon?: string | null;
  dataSourceId: string;
  properties: Record<string, unknown>;
  rawProperties: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  createdBy: string | null;
  workspaceId?: string;
  parentRecordId: string | null;
  isTemplate: boolean;
  position: string;
}

export interface UserSummary {
  userId: string;
  role: string;
  status: string;
  name: string;
  email: string;
  avatarColor?: string;
  avatarIcon?: string | null;
}
