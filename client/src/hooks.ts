import { api } from './api';
import { useLoad } from './ui';

export interface UserLite {
  _id: string;
  name: string;
  role: string;
  email: string;
  departmentId?: string;
  managerId?: string;
  active: boolean;
}

/** Organization members for owner / assignee pickers. */
export function useUsers() {
  const { data } = useLoad<UserLite[]>(() => api.get('/admin/users'), []);
  return data || [];
}

export function useProjects() {
  const { data } = useLoad<any[]>(() => api.get('/projects'), []);
  return data || [];
}

export function useWorkflows() {
  const { data } = useLoad<any[]>(() => api.get('/workflows'), []);
  return data || [];
}
