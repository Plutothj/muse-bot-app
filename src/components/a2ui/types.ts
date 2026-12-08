export type A2UIBinding = {
  path?: string;
  literalString?: string;
  literalNumber?: number;
  literalBoolean?: boolean;
};

export type A2UIComponent = {
  id: string;
  component: string;
  child?: string;
  children?: string[];
  text?: A2UIBinding;
  label?: A2UIBinding;
  usageHint?: 'h1' | 'h2' | 'h3' | 'body' | 'caption';
  variant?: string;
  options?: Array<string | { label: A2UIBinding; value: string }>;
  selection?: A2UIBinding;
  value?: A2UIBinding;
  min?: number;
  max?: number;
  step?: number;
  icon?: string;
  src?: A2UIBinding;
  template?: { componentId: string; dataBinding: string };
  action?: { name: string; context?: Record<string, A2UIBinding> };
  checks?: Array<{ type: string; value?: string }>;
  [key: string]: unknown;
};

export type A2UISurface = {
  surfaceId: string;
  rootId: string;
  componentsMap: Record<string, A2UIComponent>;
  dataModel: Record<string, unknown>;
};

export type A2UIMessage =
  | {
      createSurface: {
        surfaceId: string;
        rootComponentId: string;
        components?: A2UIComponent[];
        dataModel?: Record<string, unknown>;
      };
    }
  | { updateComponents: { surfaceId: string; components: A2UIComponent[] } }
  | { updateDataModel: { surfaceId: string; path: string; value: unknown } }
  | { deleteSurface: { surfaceId: string } };

export type A2UIActionEvent = {
  surfaceId: string;
  actionName: string;
  context: Record<string, unknown>;
};
