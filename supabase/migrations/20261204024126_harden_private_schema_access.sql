-- Keep internal database objects outside the anonymous client surface.
revoke usage on schema private from anon;
revoke create on schema private from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;

-- Future private functions created by the migration owner must not inherit PUBLIC EXECUTE.
alter default privileges for role postgres in schema private
  revoke execute on functions from public;
