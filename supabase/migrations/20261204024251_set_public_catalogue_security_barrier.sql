-- Preserve the intentionally limited owner-rights catalogue projection while
-- preventing caller predicates from being pushed through its security boundary.
alter view public.public_products set (security_barrier = true);
