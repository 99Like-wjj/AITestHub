export function ManagementIdentityTag({
  admin,
  children,
}: {
  admin: boolean;
  children: string;
}) {
  return (
    <span
      className={
        admin ? 'management-identity-tag admin' : 'management-identity-tag'
      }
    >
      {children}
    </span>
  );
}
