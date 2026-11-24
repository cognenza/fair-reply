/** Shown on the panel and the project page when the work item is not in a service project. */
export const SERVICE_PROJECT_LINE = 'Fair Reply works on service projects';

/**
 * Unknown stays allowed so a payload that omits the project type still classifies.
 * A known type other than service_desk does not.
 */
export function isServiceDeskProject(projectTypeKey: string | null | undefined): boolean {
  if (projectTypeKey == null || projectTypeKey === '') return true;
  return projectTypeKey === 'service_desk';
}
