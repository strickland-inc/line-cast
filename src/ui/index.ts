/**
 * Shared admin UI. Screens import from here, e.g.
 *   import { PageHeader, DataTable, Button } from '../../src/ui';
 * Styles: src/styles/tokens.css, base.css, components.css (loaded by the admin layouts).
 */
export {
  Button,
  LinkButton,
  type ButtonProps,
  type LinkButtonProps,
  type ButtonVariant,
  type ButtonSize,
} from './Button';
export { cx, idList } from './cx';
export { DataTable, type DataTableColumn, type DataTableProps, type SortDirection, type SortState } from './DataTable';
export { ConfirmDialog, Dialog, type ConfirmDialogProps, type DialogProps } from './Dialog';
export {
  EmptyState,
  ErrorState,
  LoadingState,
  Notification,
  StatusBadge,
  type BadgeTone,
  type EmptyStateProps,
  type ErrorStateProps,
  type LoadingStateProps,
  type NotificationProps,
  type StatusBadgeProps,
  type Tone,
} from './feedback';
export {
  Checkbox,
  Fieldset,
  FormField,
  RadioGroup,
  Select,
  Switch,
  Textarea,
  TextField,
  type CheckboxProps,
  type FieldControlProps,
  type FieldsetProps,
  type FormFieldProps,
  type RadioGroupProps,
  type RadioOption,
  type SelectOption,
  type SelectProps,
  type SwitchProps,
  type TextareaProps,
  type TextFieldProps,
} from './form';
export { Icon, iconNames, type IconName, type IconProps } from './Icon';
export {
  Breadcrumbs,
  Card,
  ChatBubble,
  PageHeader,
  StatCard,
  type BreadcrumbsProps,
  type CardProps,
  type ChatBubbleProps,
  type Crumb,
  type PageHeaderProps,
  type StatCardProps,
} from './layout';
export { Pagination, pageItems, type PaginationProps } from './Pagination';
export { Tabs, type TabItem, type TabsProps } from './Tabs';
export { SkipLink, VisuallyHidden } from './VisuallyHidden';
export { AccountSwitcher, type AccountSwitcherProps } from './shell/AccountSwitcher';
export { AdminShell, type AdminShellProps } from './shell/AdminShell';
export { adminNav, navMatch, visibleNav, type NavGroup, type NavItem } from './shell/nav';
export {
  ADMIN_SHELL_SHARED_KEY,
  DEFAULT_SHELL_ENDPOINTS,
  roleLabel,
  type AdminShellData,
  type ShellEndpoints,
  type ShellLineAccount,
  type ShellQuotaNotice,
  type ShellStaff,
  type StaffRole,
} from './shell/types';
