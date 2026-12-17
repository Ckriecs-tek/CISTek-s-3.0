# Security Specification — CISTek ERP Firestore Rules

## 1. Data Invariants
1. Default-deny catch-all (`match /{document=**} { allow read, write: if false; }`) blocks any unmapped path.
2. Only verified Google-authenticated users (`request.auth != null && request.auth.token.email_verified == true`) may access Firestore.
3. Only `ckriecss@gmail.com` (verified email) holds `isSuperAdmin()` privileges to modify any company's `status`, `vencimiento`, or `plan`.
4. Company owners/members can only read or write documents inside `/companies/{companyId}` if they own the company (`ownerUid == request.auth.uid`) or are an active member in `/companies/{companyId}/members/{request.auth.uid}`.
5. Every `create` and `update` calls its entity's `isValid*()` helper, checks exact allowed keys (`hasAll`/`hasOnly` on create, `affectedKeys().hasOnly(...)` on update), enforces `.size()` limits on all strings, enforces server timestamps (`request.time`), and locks immutable fields (`ownerUid`, `companyId`, `createdAt`).
6. No `allow list` delegates security to the client: every `list` rule evaluates `resource.data` against `request.auth.uid` or verified parent ownership.

## 2. Dirty Dozen Rejection Payloads
1. Unauthenticated read/write to `/companies/emp_1` -> PERMISSION_DENIED.
2. Unverified email (`email_verified: false`) pretending to be `ckriecss@gmail.com` -> PERMISSION_DENIED.
3. Company owner modifying their own `vencimiento` or `status` on `/companies/{companyId}` -> PERMISSION_DENIED.
4. Adding a ghost/shadow field (`isVerified: true`) to `CompanyCloud`, `CompanyMember`, `CloudTransaction`, or `CatalogCloudItem` -> PERMISSION_DENIED.
5. Oversized string (> 128 chars) in document ID `{txId}` -> PERMISSION_DENIED.
6. Client-spoofed `createdAt` or `updatedAt` timestamp not equal to `request.time` -> PERMISSION_DENIED.
7. Cross-tenant read on `/companies/other_emp/transactions/{txId}` -> PERMISSION_DENIED.
8. Non-member creating a transaction inside `/companies/other_emp/transactions/{txId}` -> PERMISSION_DENIED.
9. Overwriting `ownerUid` or `companyId` during update -> PERMISSION_DENIED.
10. Non-super-admin self-assigning `role: 'creador'` in `/companies/{companyId}/members/{uid}` -> PERMISSION_DENIED.
11. Unbounded string (> 240 chars) in `concepto` or invalid `status` enum -> PERMISSION_DENIED.
12. Querying `list` on `/companies` without matching `ownerUid == request.auth.uid` -> PERMISSION_DENIED.
