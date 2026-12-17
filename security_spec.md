
## BackupMeta & BackupSections Invariants (Cloud Backup & Restore)
1. Only `isCompanyOwner(companyId)` or `isSuperAdmin()` (with `email_verified == true`) may read, create, update, or delete `backupMeta` or `backupSections`. Regular `members` are strictly denied.
2. `backupMeta/{metaId}` only permits `metaId == 'latest'` and disables `list` (`allow list: if false`).
3. Every `backupSections/{sectionId}` enforces `kind in ['array', 'object']`, exclusive presence of `items` (list `<= 5000` maps) or `payload` (map), `0 <= partIndex < totalParts <= 50`, and strict `hasAll`/`hasOnly` keys (no shadow fields).
4. `ownerUid`, `companyId`, `sectionId`, and `createdAt` are immutable on update; `updatedAt == request.time` is strictly enforced.

### Additional Adversarial Payloads (Must Return PERMISSION_DENIED)
- Employee (`isCompanyMember` but not `ownerUid`) reading `/companies/c1/backupSections/users`.
- Unverified email matching super-admin reading `/companies/c1/backupMeta/latest`.
- Creating `/companies/c1/backupMeta/other` (non-`latest` ID).
- Creating a `backupSections` doc with both `items` and `payload`, or with `kind: 'array'` and `payload`.
- Shadow field `isPublic: true` on `backupMeta` or `backupSections`.
- Forged `ownerUid` or client-supplied `updatedAt != request.time`.
- `partIndex: 5, totalParts: 3` or `sectionIds.size() > 120`.
