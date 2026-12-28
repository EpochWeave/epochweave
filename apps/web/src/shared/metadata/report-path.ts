/** Where a report opens: dashboards on the dashboard page, others on the report page. */
export function reportPath(r: { id: string; props: { kind?: string } }): string {
  const key = r.id.slice('report:'.length);
  return r.props.kind === 'dashboard' ? `/d/${key}` : `/r/${key}`;
}
