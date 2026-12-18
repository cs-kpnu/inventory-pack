export type UserRole = 'Admin' | 'Operator';

export interface AuthUserDto {
  id: string;
  email: string;
  displayName: string | null;
  role: UserRole;
  avatarUrl?: string | null;
}

export interface AuthMeResponse {
  authenticated: boolean;
  user: AuthUserDto | null;
}

export interface AuthConfigResponse {
  googleClientId: string | null;
  devBypassActive: boolean;
}
