import { AI_MIGRATIONS } from '@ew/platform/ai-gateway';
import { AUTHZ_MIGRATIONS } from '@ew/platform/authz';
import { CONNECTIONS_MIGRATIONS } from '@ew/platform/connections';
import { PERSONAL_DASHBOARDS_MIGRATIONS, PERSONAL_VIEWS_MIGRATIONS } from '@ew/platform/data';
import { EVENTS_MIGRATIONS } from '@ew/platform/events';
import { IDENTITY_MIGRATIONS } from '@ew/platform/identity';
import { STAFF_MIGRATIONS } from '@ew/platform/staff';
import { PLATFORM_MIGRATIONS } from '@ew/platform/tenancy';
import { WORKFLOW_MIGRATIONS } from '@ew/runtime/workflows';
import { CONSOLE_MIGRATIONS } from '../console/console';
import { ANNOUNCEMENT_MIGRATIONS } from '../operations/announcements';
import { SWITCH_MIGRATIONS } from '../operations/switches';
import { SETUP_MIGRATIONS } from '../operations/workspace-setup';
import { ASSISTANT_MIGRATIONS } from '../operations/assistant-threads';
import { NOTIFICATION_MIGRATIONS } from '../operations/notifications';
import { REGISTRY_MIGRATIONS } from '../registry/migrations';

/** Every migration the platform owns, in the order they must apply (later lists reference earlier tables). */
export const ALL_MIGRATIONS = [
  ...PLATFORM_MIGRATIONS,
  ...IDENTITY_MIGRATIONS,
  ...EVENTS_MIGRATIONS,
  ...AUTHZ_MIGRATIONS,
  ...WORKFLOW_MIGRATIONS,
  ...CONNECTIONS_MIGRATIONS,
  ...PERSONAL_VIEWS_MIGRATIONS,
  ...AI_MIGRATIONS,
  ...STAFF_MIGRATIONS,
  ...REGISTRY_MIGRATIONS,
  ...CONSOLE_MIGRATIONS,
  ...SWITCH_MIGRATIONS,
  ...ANNOUNCEMENT_MIGRATIONS,
  ...SETUP_MIGRATIONS,
  ...NOTIFICATION_MIGRATIONS,
  ...PERSONAL_DASHBOARDS_MIGRATIONS,
  ...ASSISTANT_MIGRATIONS,
];
