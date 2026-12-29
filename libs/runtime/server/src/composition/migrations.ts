import { AI_MIGRATIONS } from '@ew/platform/ai-gateway';
import { AUTHZ_MIGRATIONS } from '@ew/platform/authz';
import { CONNECTIONS_MIGRATIONS } from '@ew/platform/connections';
import { PERSONAL_DASHBOARDS_MIGRATIONS, PERSONAL_VIEWS_MIGRATIONS } from '@ew/platform/data';
import { EVENTS_MIGRATIONS } from '@ew/platform/events';
import { IDENTITY_MIGRATIONS } from '@ew/platform/identity';
import { STAFF_MIGRATIONS } from '@ew/platform/staff';
import { PLATFORM_MIGRATIONS } from '@ew/platform/tenancy';
import { WORKFLOW_MIGRATIONS } from '@ew/runtime/workflows';
import { ANNOUNCEMENT_MIGRATIONS, CONSOLE_MIGRATIONS, SWITCH_MIGRATIONS } from '@ew/runtime/console';
import { SETUP_MIGRATIONS } from '../workspace/setup';
import { ASSISTANT_MIGRATIONS } from '../workspace/assistant-threads';
import { PUBLIC_PAGE_MIGRATIONS } from '../workspace/public-pages';
import { NOTIFICATION_MIGRATIONS } from '../workspace/notifications';
import { LOGIN_RIGHTS_MIGRATIONS } from '../schema/login-rights';
import { REGISTRY_MIGRATIONS } from '@ew/runtime/registry';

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
  ...LOGIN_RIGHTS_MIGRATIONS,
  // After the logins it grants to.
  ...PUBLIC_PAGE_MIGRATIONS,
];
