export const WALLET_STORE_URL = 'https://chromewebstore.google.com/detail/concordium-wallet/mnnkpffndmickbiakofclnpoiajlegmg';
export const WALLET_SETUP_URL = 'https://docs.concordium.com/en/mainnet/docs/browser-wallet/setup-browser-wallet.html';

/** Shown when no Concordium Browser Wallet extension is detected: the official install links, in plain steps. */
export function WalletInstall() {
  return (
    <div role="status" data-testid="wallet-install" className="rounded-xl border border-signal/60 bg-raise p-3 text-sm">
      <p className="font-semibold">No Concordium Browser Wallet found in this browser.</p>
      <p className="mt-1 text-muted">The real run needs the Concordium Wallet for Web, a browser extension for Chrome, Brave, Edge or Opera on a computer (not on a phone browser). Install it, switch it to <strong className="text-ink">Testnet</strong>, create a testnet identity and account, then reload this page.</p>
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1"><a className="font-semibold underline" href={WALLET_STORE_URL} target="_blank" rel="noreferrer">Install from the Chrome Web Store ↗</a><a className="underline" href={WALLET_SETUP_URL} target="_blank" rel="noreferrer">Official setup guide ↗</a></p>
      <p className="mt-2 text-muted">No wallet? <a className="underline" href="/try">The quick demo</a> runs the whole loop without one.</p>
    </div>
  );
}
