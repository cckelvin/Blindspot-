import { useState } from 'react';
import { Download, Share, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { canInstall, hasNativePrompt, isIOS, promptInstall } = usePWAInstall();
  const isOnline = useOnlineStatus();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const handleClick = async () => {
    if (hasNativePrompt) {
      await promptInstall();
    } else if (isIOS) {
      setShowIOSGuide(true);
    }
  };

  return (
    <div className="pointer-events-auto flex items-center gap-1.5">
      {!isOnline && (
        <span className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md border border-[#e5a93c]/40 bg-[#141310]/85 text-[11px] font-mono text-[#e5a93c] whitespace-nowrap shrink-0">
          <WifiOff className="w-3.5 h-3.5" />
          <span>Offline</span>
        </span>
      )}

      {canInstall && (
        <button
          type="button"
          onClick={handleClick}
          className="inline-flex items-center gap-1.5 h-10 sm:h-11 px-2.5 sm:px-3 rounded-md border border-white/20 bg-[#141310]/80 text-xs font-medium text-[#f5f2eb] hover:bg-[#24211b] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          aria-label="Install Blindspot Airing for offline play"
        >
          <Download className="w-4 h-4 text-[#e5a93c]" />
          <span className="hidden sm:inline">Cache App</span>
        </button>
      )}

      {showIOSGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0f0e0c]/82"
          onClick={() => setShowIOSGuide(false)}
        >
          <div
            className="w-full max-w-xs p-5 rounded-md bg-[#1a1814] border border-white/20 text-[#f5f2eb] flex flex-col gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <h3 className="font-display text-2xl font-bold leading-none">
                Save Offline
              </h3>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="p-1 text-[#bfb6a4] hover:text-white cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#d9d2c4] leading-relaxed">
              Tap <Share className="inline w-3.5 h-3.5 mx-0.5 text-[#e5a93c]" /> Share in Safari, then choose <strong className="text-white">Add to Home Screen</strong> so Blindspot Airing and all 3D squad assets stay cached locally.
            </p>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full py-2 rounded bg-[#e5a93c] text-[#171410] text-xs font-semibold cursor-pointer"
            >
              Got It
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
