export default function App() {
  const params = new URLSearchParams(window.location.search);

  function extractSiteFromReferrer(): string | null {
    const ref = document.referrer;
    if (!ref) return null;

    // Best-effort: search common referrer params used by redirectors (Google, etc).
    // Example (Google): https://www.google.com/url?q=https://www.reddit.com/...&sa=U
    const refUrl = (() => {
      try {
        return new URL(ref);
      } catch {
        return null;
      }
    })();
    if (!refUrl) return null;

    const keysToTry = ['url', 'q', 'u', 'target', 'dest', 'destination', 'link'];
    for (const key of keysToTry) {
      const rawVal = refUrl.searchParams.get(key);
      if (!rawVal) continue;

      // searchParams already returns decoded values, but be defensive.
      const val = (() => {
        try {
          return decodeURIComponent(rawVal);
        } catch {
          return rawVal;
        }
      })();

      // If the param holds a full URL, parse it and extract the hostname.
      const looksLikeUrl = val.includes('://') || val.startsWith('//');
      if (!looksLikeUrl) continue;

      const urlToParse = val.startsWith('//') ? `https:${val}` : val;
      try {
        return new URL(urlToParse).hostname;
      } catch {
        // keep trying other params
      }
    }

    return null;
  }

  const site = params.get('site') ?? extractSiteFromReferrer() ?? 'this site';

  function openOptions() {
    browser.runtime.openOptionsPage();
  }

  return (
    <div className="min-h-screen bg-forest-950 flex items-center justify-center px-4">
      <div className="text-center max-w-md">
        <div className="text-6xl mb-6">🚫</div>
        <h1 className="text-3xl font-bold text-emerald-400 mb-4">This site is blocked</h1>
        <p className="text-slate-300 text-lg mb-2">
          You blocked <span className="font-semibold text-slate-100">{site}</span> to stay focused.
        </p>
        <p className="text-slate-400 text-base mb-8 italic">
          The urge will pass. It always does.
        </p>
        <button
          onClick={openOptions}
          className="bg-emerald-500 hover:bg-emerald-400 text-forest-950 font-semibold px-6 py-3 rounded-lg transition-colors text-base"
        >
          Manage my blocklist →
        </button>
      </div>
    </div>
  );
}
