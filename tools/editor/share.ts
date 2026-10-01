/**
 * Editor share button (editor-share-mix_20261001): mints — idempotently —
 * the current edit's public share id and puts the /e/<share> link on the
 * clipboard. The server gates minting (owning user or account admin); the
 * button shows the HTTP status on refusal. Logic lives here; page.ts only
 * wires it (standing modularization rule).
 */
import { editShareUrl, mintEditShare } from '@qord/protocol';

let lastShareLink: string | null = null;

/** The most recent minted share link (debug-hook surface for drivers). */
export function lastLink(): string | null {
  return lastShareLink;
}

export function wireShareButton(editId: number, token: string): void {
  const button = document.getElementById('btn-share');
  if (!button) return;
  const status = document.getElementById('status');
  button.onclick = () => {
    void (async () => {
      if (status) status.textContent = 'minting share link…';
      try {
        const minted = await mintEditShare({ baseUrl: '', token, editId });
        if (!minted.ok) {
          if (status) status.textContent = minted.status === 403
            ? 'sharing is for the edit\u2019s owner or an account admin'
            : `share failed: HTTP ${minted.status}`;
          return;
        }
        lastShareLink = editShareUrl(location.origin, minted.share);
        if (status) status.textContent = `share link copied — ${lastShareLink}`;
        try {
          await navigator.clipboard.writeText(lastShareLink);
        } catch {
          // Clipboard permission denied: the status line still shows it.
        }
      } catch (e) {
        if (status) status.textContent = `share failed: ${e instanceof Error ? e.message : String(e)}`;
      }
    })();
  };
}
