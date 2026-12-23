import type { ProjectDto } from '@teevrakarya/shared';
import { useOutletContext } from 'react-router';

export interface ProjectOutletContext {
  project: ProjectDto;
}

export function useProjectContext(): ProjectOutletContext {
  return useOutletContext<ProjectOutletContext>();
}
