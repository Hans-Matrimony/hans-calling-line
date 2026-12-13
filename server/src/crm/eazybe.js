import { createHash, randomBytes } from 'node:crypto';
import { fail, one } from './store.js';

// This integration only reads CRM users. It never changes the Laravel CRM bridge or its mapping.
export function createEazybeSessions(store, user) {
  const q = store.query;
  const digest = ticket => createHash('sha256').update(ticket).digest('hex');
  const mobile = value => {
    const digits = String(value || '').replace(/\D/g, '').replace(/^00/, '');
    const national = digits.length === 11 && digits.startsWith('0') ? digits.slice(1) : digits;
    if (/^[6-9]\d{9}$/.test(national)) return '91' + national;
    return /^91[6-9]\d{9}$/.test(national) ? national : null;
  };
  return {
    async issue({ workspaceId, verifiedMobile }) {
      if (!Number.isSafeInteger(workspaceId) || workspaceId <= 0) throw fail(422, 'Invalid app identity.');
      const mapping = await one(q, 'SELECT crm_user_id FROM hans_calling_eazybe_mappings WHERE workspace_id=?', [workspaceId]);
      let actor;
      if (mapping) {
        actor = await user(mapping.crm_user_id);
        if (!actor) throw fail(403, 'The mapped CRM TSE is inactive. Contact your CRM administrator.');
      } else {
        const number = mobile(verifiedMobile);
        if (!number) throw fail(422, 'Verify your Eazybe mobile number or ask your CRM administrator to map your account.');
        // Normalize existing CRM formatting without modifying CRM records. Never guess duplicate matches.
        const rows = await q(`SELECT id,mobile FROM users WHERE active_status=1 AND role IN (3,5,7)
          AND RIGHT(REGEXP_REPLACE(COALESCE(mobile,''),'[^0-9]',''),10)=?`, [number.slice(-10)]);
        const matches = rows.filter(row => mobile(row.mobile) === number);
        if (matches.length > 1) throw fail(409, 'This mobile matches multiple CRM TSEs. Ask your CRM administrator to map your account.');
        if (!matches.length) throw fail(404, 'No active CRM TSE matches your verified mobile. Ask your CRM administrator to map your account.');
        actor = await user(matches[0].id);
      }
      if (!actor) throw fail(403, 'The CRM TSE is inactive.');
      await q('DELETE FROM hans_calling_eazybe_tickets WHERE expires_at<=UTC_TIMESTAMP(3)');
      const ticket = randomBytes(32).toString('hex');
      await q(`INSERT INTO hans_calling_eazybe_tickets(token_hash,workspace_id,crm_user_id,expires_at)
        VALUES(?,?,?,DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 60 SECOND))`, [digest(ticket), workspaceId, actor.id]);
      return { ticket, expires_in: 60 };
    },
    async consume(ticket) {
      if (typeof ticket !== 'string' || !/^[a-f0-9]{64}$/.test(ticket)) throw fail(401, 'Invalid or expired app session.');
      const hash = digest(ticket);
      const row = await one(q, 'SELECT crm_user_id FROM hans_calling_eazybe_tickets WHERE token_hash=? AND expires_at>UTC_TIMESTAMP(3)', [hash]);
      if (!row) throw fail(401, 'Invalid or expired app session.');
      const deleted = await q('DELETE FROM hans_calling_eazybe_tickets WHERE token_hash=? AND expires_at>UTC_TIMESTAMP(3)', [hash]);
      if (deleted.affectedRows !== 1) throw fail(401, 'Invalid or expired app session.');
      const actor = await user(row.crm_user_id);
      if (!actor) throw fail(403, 'The CRM TSE is inactive.');
      return actor;
    },
  };
}
