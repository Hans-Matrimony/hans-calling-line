# Eazybe Android IVR integration

## Mobile dialer layout

The executive workspace opens on a phone-style Dialer: large number display, 3-by-4 keypad, letter labels, backspace and a green Call control. Hold backspace to clear; hold 0 for +. The built-in keypad avoids opening the system keyboard; Type / paste switches to an editable number field and hides the built-in pad until Dialpad is selected again. Indian +91 numbers normalize without repeating the country prefix. Star/hash keys enter characters but service codes do not submit as stripped mobile calls; the existing Indian-mobile calling contract is unchanged. Requested leads, incoming callbacks and reports remain available through compact navigation. The workspace supplies `surfaceId` for its phone-style call screen: centered number, connecting/ringing state, answered-call duration, round Mute and red End Call controls. It uses the existing calling API and audio-readiness gate. CRM integrations omit that presentation setting and retain their existing popup, endpoint payloads and call behavior.

The workspace's elapsed timer ticks locally at one-second boundaries using the persisted answer timestamp. It runs independently of the existing call-status API polling, so a delayed response does not turn the display into jumps of two or three seconds. It stops on disconnect and uses the provider's end timestamp when the completed call is observed. The backend's billing and duration records are unchanged. Browser regression checks delay the status API for five seconds while checking consecutive timer ticks and verify the clock stops after End Call.

The dialer and active phone screen omit the repeated Hans Calling / Dialer heading; refresh and logout remain in a compact utility row. Reporting and admin screens retain their headings.

The Android host resizes for the number keyboard, temporarily hides non-calling header/navigation chrome, and restores host settings when leaving IVR. Short viewports use compact controls; the keyboard is dismissed when a call starts. Browser regression checks cover 320/360-pixel phones, a 260-pixel-high keyboard viewport, landscape/desktop call controls, callbacks, consent, admin assignment and recording playback. These mocked checks do not establish real two-way voice quality.

Dashboard polling pauses while the document is hidden and cancels its in-flight fetches when the Android WebView stops. Returning to the foreground or regaining connectivity refreshes immediately. Aborted and superseded responses cannot replace current data or create a false dashboard error; the last successful data remains visible during a genuine refresh failure. Server errors remain actionable through Try again. This changes only the standalone workspace's fetching lifecycle, without changing CRM API routes, permissions, storage or the legacy CRM popup.

The Eazybe Android app has an IVR navigation item that opens the existing Calling Line UI at `https://hans-calling-line.api.hansastro.com/`. It uses the same Plivo account, CRM TSE identity, MySQL calling tables, signed provider callbacks and recording playback. No shared server credential, CRM password, Plivo secret or WhatsApp token is embedded in Android. Native SIM call tracking and its MongoDB API remain independent.

## Separate Eazybe identity bridge; existing CRM path preserved

The CRM's actual calling flow uses Laravel's authenticated user. `CallingController::proxy()` forwards the trusted `X-CRM-User-ID` and server-side bearer token to Calling Line's `/api/integrations/crm/*` endpoints. Staff do not need a separate Calling Line account for this CRM flow.

The Eazybe API now provides `POST /ivr/session` under its existing API prefix. It verifies workspace credentials plus a separate OTP-issued IVR proof, then calls Calling Line's new `POST /api/integrations/eazybe/session` with a dedicated server-only `EAZYBE_BRIDGE_TOKEN`. Calling Line first checks `hans_calling_eazybe_mappings.workspace_id`; if an explicit mapping exists it takes priority. Otherwise it matches the OTP-verified mobile against an active CRM TSE (roles 3, 5 or 7). Multiple matches are rejected rather than selecting a different staff account. Inactive explicit mappings do not fall back to mobile matching.

The result is a random single-use, 60-second ticket, stored only as a hash. Android POSTs it to `/integrations/eazybe/session`, which sets the existing HTTP-only calling cookie and redirects to the dialer UI. Tickets and Eazybe credentials never appear in URLs. The original Laravel `/api/integrations/crm/*` route, `CRM_QUEUE_TOKEN`, browser logins and user records are preserved. Missing Eazybe configuration does not disable the existing CRM route.

Legacy Eazybe registration returns its general workspace token without OTP verification, so that token alone cannot safely grant CRM access. Only successful mobile/email OTP verification issues `ivr_auth_token`; its hash and the verified mobile snapshot are stored server-side. The shared workspace serializer, Google signup compatibility route and legacy registration do not expose this proof. Mobile OTP enables mobile matching; email OTP can use an explicit mapping. OTP bypass does not issue IVR proof. Existing installations need one fresh OTP login after the Eazybe API deployment. Android preserves this field across workspace serialization. Existing Calling Line login is available as a fallback; reporting-only admin accounts keep their current role.

Configure `EAZYBE_BRIDGE_TOKEN` (same random value, at least 32 characters) on both Calling Line and Eazybe API servers. Set `HANS_CALLING_URL=https://hans-calling-line.api.hansastro.com/` on the Eazybe API. Keep `OTP_BYPASS=false`. Run the additive Calling Line migration before enabling the app bridge. Optional explicit mappings can be maintained through a parameterized administrative database operation such as `INSERT INTO hans_calling_eazybe_mappings(workspace_id,crm_user_id) VALUES(?,?) ON DUPLICATE KEY UPDATE crm_user_id=VALUES(crm_user_id),updated_at=UTC_TIMESTAMP(3)` using verified internal account IDs. There is no client API for choosing an arbitrary TSE.

Coolify's live application tracks `master` and has automatic deployment enabled. A push to that branch is therefore a production rollout, not just a source backup.

Pre-push checks on 13 December 2026 passed the final full Android suite (237 tests), Eazybe API tests (38), CRM MySQL integration, legacy backend suite and both browser suites. Regressions cover Eazybe mobile/explicit mapping, OTP proof isolation, duplicate identities, single-use/expired tickets, inactive TSEs, and unchanged CRM logins/bridge. CRM calling also remains responsive while a WhatsApp send is blocked. The final APK was installed on the Samsung SM-S901E: the OTP connection message, existing admin login fallback and first microphone grant passed; the audio track ran at 48 kHz mono and ended without saving audio. Admin calling remained HTTP 403. These checks do not replace mobile identity bootstrap and a controlled real call after deployment of both API servers. No real calls or messages were sent.

The deployed health endpoint was checked on 11 December 2026 and returned `{"ok":true,"storage":"crm_mysql"}`. Source integration does not deploy the server or run production migrations.

## Staff flow

Sign in to Eazybe using mobile OTP and open IVR. The app connects the mapped TSE automatically. If automatic connection is unavailable, the error explains the issue and offers the existing Calling Line login. Requested leads and manual Indian mobile dialling use the existing microphone/Plivo browser audio flow. The microphone is requested only when Call is pressed. Keep the IVR screen open during outgoing calls. Leaving the screen requests disconnection; network failures are also handled by the existing provider cancellation/idle recovery worker. Incoming calls continue to ring the configured staff mobile even if the app is closed.

Incoming & callbacks lists inbound calls, missed calls, assigned TSE, callback status and WhatsApp delivery. A missed call creates one durable callback after a 30-second final-event grace period. Staff can call back or mark the task done. The backend resolves callback numbers from the owned task, not a client-supplied phone number. Admins can assign fallback/unowned tasks to an active TSE. Closing a task does not automatically close other missed calls from that customer.

The IVR greeting/parent leg does not count as a staff answer. Answer callbacks, a completed Dial result or positive staff-leg duration establish connection. A missing terminal callback is reconciled against Plivo; uncertain agent outcomes are marked for review rather than automatically acknowledged. Provider voicemail can still answer a routed staff mobile; voicemail detection is not introduced by this change.

## Server configuration

Keep `CALLING_STORAGE=crm_mysql`, the existing `CRM_DB_*`, `PLIVO_*`, caller IDs and inbound routing. Run the existing migration command on deployment to create the additive `hans_calling_callbacks`, `hans_calling_whatsapp_consent` and consent audit tables in the existing CRM MySQL database. No source CRM tables are modified. Preserve existing tables and data.

Set these server-only values to enable official WhatsApp template sends:

```text
IVR_WHATSAPP_ENABLED=true
WHATSAPP_GRAPH_VERSION=<supported Meta Graph version>
WHATSAPP_PHONE_NUMBER_ID=<approved sender phone ID>
WHATSAPP_ACCESS_TOKEN=<server token with messaging permission>
WHATSAPP_TEMPLATE_NAME=<approved missed-call acknowledgement>
WHATSAPP_TEMPLATE_LANGUAGE=en
WHATSAPP_APP_SECRET=<Meta application secret>
WHATSAPP_VERIFY_TOKEN=<random webhook verification token>
```

Suggested template: "Hi, thank you for calling {{1}}. We're sorry we missed your call. Our team will call you back during business hours." For that exact one-parameter template set `WHATSAPP_BUSINESS_NAME` to the actual business name. For a template with no parameters, leave that variable empty. Submit and approve the actual template before enabling sends; template approval/category and sender eligibility are external requirements.

For a separate Cloud sender (`WHATSAPP_EVENT_SOURCE=cloud`, the default), configure Meta's callback URL as `PUBLIC_URL/webhooks/whatsapp`, subscribe to messages/status events, and use the verification token above. POST requests require the HMAC signature of the raw body. The handler tracks sent/delivered/read/failed statuses without regressing when events arrive out of order. Incoming STOP/UNSUBSCRIBE/OPT OUT messages revoke recorded consent.

For an out-of-window template, record affirmative customer permission using the task's Record consent action and its evidence/source (for example a dated registration opt-in or recorded IVR permission), or reuse existing consent in the selected CRM bot conversation. A missed phone call does not open WhatsApp's service window or establish permission by itself. Existing in-window customer service conversations need no separate custom opt-in record. Consent changes have an audit history. The worker rechecks consent/opt-out and task completion immediately before sending and limits acknowledgements to one per customer per 24 hours. Messages older than 24 hours expire. Callback history is backfilled for up to seven days.

### Existing Hans Matrimony WSP sender

The selected existing sender ends in 0682 and already uses the CRM's signed `/whatsapp-bot/webhook`. Keep that callback URL and its bot worker unchanged. Set `WHATSAPP_EVENT_SOURCE=crm_bot` and reuse that sender's server-only phone ID, access token and Graph version. Calling Line writes its outgoing acknowledgement to the existing `whatsapp_bot_messages` outbox as `sending`, with a deterministic request key, then performs exactly one Meta request. The existing bot only sends `queued` messages, so it cannot duplicate the IVR send. The existing webhook matches that request key even if status arrives before the HTTP response. Calling Line reads the resulting delivery statuses back into callback history, preserving monotonic status and recovering uncertain sends without retrying them. The message also appears in the existing CRM conversation.

The bridge reads the existing conversation's latest incoming timestamp and opt-out state. Within 24 hours, it sends the callback acknowledgement as a service text without a second opt-in field. Outside that window, it needs existing permission and an approved configured callback template. This acknowledgement is triggered by a missed phone call; the separate five-hour contextual WhatsApp follow-up schedule remains unchanged. Dates follow the CRM's existing Asia/Kolkata storage convention. The bridge does not alter CRM users, lead data, bot settings or webhook routing.

Before enabling sends, use the authenticated, server-only `GET /api/integrations/eazybe/whatsapp` readiness endpoint with the dedicated Eazybe bridge credential. It verifies the existing bot tables and reports prior accepted callback-template names without exposing customer messages. Keep `IVR_WHATSAPP_ENABLED=false` until sender/schema, the controlled test and required template configuration are verified. No WhatsApp bot migration is run by Calling Line.

Missing configuration or permission does not remove callbacks. Failed and uncertain sends are visible to staff. An uncertain network result or interrupted send is not automatically retried: check the provider before taking further action, to avoid duplicate messages. This version does not automate response interpretation beyond explicit opt-out keywords.

## Android configuration and security

The Android host supports in-call earpiece/speaker switching through a private `WebMessagePort` transferred only to the configured HTTPS main frame. The shared widget enables its Speaker button only after native routing acknowledgement; a regular browser or older APK does not receive a non-functional toggle. Android 12+ uses communication-device selection, with communication mode and speaker routing on older versions. Wired headset output is respected. Routing and volume-key ownership are released on call end, SDK disconnect, navigation and host stop; no volume level is forced. Physical two-way audio and earpiece/speaker verification still require a handset test.

Executive call history uses date groups in IST, call result/duration, expandable details, recordings and manual redial through the existing API. Executive views omit costs; admin reports retain billing fields and stored accounting data is unchanged. Incoming calls remain in Incoming & callbacks.

The default URL is the existing Calling Line origin. Override `IVR_CALLING_URL` in the build process environment if the deployment origin changes. Only a root HTTPS origin with the default port is supported. Third-party navigation, mixed content, local file access and third-party cookies are disabled. Only audio capture from the configured HTTPS document can receive microphone permission. CRM session cookies and origin storage are cleared on Eazybe logout/workspace change. Incoming mobile routing requires no Android background microphone service.

## Validation

```text
node --test server/scripts/whatsapp-transport-test.mjs
node server/scripts/test-crm-mysql.mjs
npm run lint --prefix client
npm run build --prefix client
node client/tests/crm-widget-test.cjs
node client/tests/ivr-workspace-test.cjs
node client/tests/ivr-dialer-test.cjs
node client/tests/ivr-history-test.cjs
node client/tests/ivr-layout-test.cjs
```

`MYSQLD_PATH` selects a local MySQL binary. The integration test initializes a disposable loopback-only database and mocks Plivo and WhatsApp. It verifies missed versus answered calls, consent, concurrent workers, cooldown, uncertain sends, late events, role ownership, admin assignment, provider recovery, callback dialling and signed delivery events. No automated test places a real call or sends a real message.

Browser tests require Playwright in the local test environment; `PLAYWRIGHT_CHANNEL=chrome` selects installed Chrome. The IVR UI test checks both phone and desktop layouts, callback actions, consent, assignment, completion and inline recording playback with mocked APIs. The worker also rotates blocked tasks so calls beyond the first 100 queued items continue to be processed.

The layout suite checks 13 viewport sizes across admin/executive screens, long/empty/error data, SQL/ISO/invalid timestamps and login errors. Admin navigation stays available in landscape report views; wide tables scroll inside their panels. Long table values have bounded rows and full titles, exact totals remain available beside compact large-number summaries, and provider error details expand without widening the page. Empty states render outside wide tables. A current call/result owns the dialer surface until Close or navigation; disabled idle controls also notify the workspace when hidden, preventing a blank screen. Compact phone-call/keyboard mode retains its existing minimal chrome.

Build Android with the existing project JDK: `gradlew.bat :app:testDebugUnitTest :app:assembleDebug`. New tests cover origin validation and microphone denial for untrusted, mixed-resource and background requests.

Before rollout, deploy the backend/client together, run additive migrations, confirm the existing Plivo inbound Answer/Hangup URLs in `crm-inbound-mobile.md`, configure and verify Meta's sender/template/webhook, then perform a controlled real-device call and missed-call test with an opted-in test recipient. Live PSTN audio and WhatsApp delivery require that configuration and are not proven by mocks.
