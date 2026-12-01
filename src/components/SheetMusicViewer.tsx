import React, { useEffect, useRef, useState, useCallback } from 'react';
import { OpenSheetMusicDisplay, CursorType } from 'opensheetmusicdisplay';
import { ExternalLink, FileText, RefreshCw, ZoomIn, ZoomOut } from 'lucide-react';
import { authFetch } from '../lib/authFetch';

interface TimelineStep {
  timeMs: number;
  measureIndex: number;
}

interface SheetMusicViewerProps {
  songTitle: string;
  musicXmlUrl?: string | null;
  sheetMusicPdfUrl?: string | null;
  fallbackBpm?: number;
  currentTimeMsRef: React.MutableRefObject<number>;
  cursorSyncCallbackRef: React.MutableRefObject<((timeMs: number) => void) | null>;
  isFullscreen?: boolean;
}

export const SheetMusicViewer: React.FC<SheetMusicViewerProps> = ({
  songTitle,
  musicXmlUrl,
  sheetMusicPdfUrl,
  fallbackBpm = 120,
  currentTimeMsRef,
  cursorSyncCallbackRef,
  isFullscreen = false,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const osmdMountRef = useRef<HTMLDivElement | null>(null);
  const osmdInstanceRef = useRef<OpenSheetMusicDisplay | null>(null);
  const stepsRef = useRef<TimelineStep[]>([]);
  const currentStepIdxRef = useRef<number>(-1);
  const lastScrolledTopRef = useRef<number>(-1);
  const measureBadgeRef = useRef<HTMLSpanElement | null>(null);
  const isReadyRef = useRef<boolean>(false);
  const isInternalRenderRef = useRef<boolean>(false);
  const payloadCacheRef = useRef<Map<string, string | Blob>>(new Map());

  const hasManualZoomRef = useRef<boolean>(false);
  const lastIsMobileViewportRef = useRef<boolean>(
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );

  const getResponsiveDefaultZoom = useCallback((): number => {
    if (typeof window === 'undefined') return 0.9;
    return window.innerWidth < 768 ? 0.72 : 0.9;
  }, []);

  const [zoom, setZoom] = useState<number>(() => getResponsiveDefaultZoom());
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [totalMeasures, setTotalMeasures] = useState<number>(0);

  // Keep default zoom aligned when crossing mobile/desktop breakpoint unless user zoomed manually
  useEffect(() => {
    const handleViewportResize = () => {
      const isMobile = window.innerWidth < 768;
      if (isMobile !== lastIsMobileViewportRef.current) {
        lastIsMobileViewportRef.current = isMobile;
        if (!hasManualZoomRef.current) {
          setZoom(isMobile ? 0.72 : 0.9);
        }
      }
    };
    window.addEventListener('resize', handleViewportResize);
    return () => window.removeEventListener('resize', handleViewportResize);
  }, []);

  const updateMeasureBadge = useCallback((measureIndex: number) => {
    if (measureBadgeRef.current) {
      measureBadgeRef.current.textContent = `Measure ${Math.max(1, measureIndex + 1)}`;
    }
  }, []);

  const scrollCursorIntoView = useCallback((cursorEl: HTMLElement | null | undefined) => {
    const scroller = scrollContainerRef.current;
    if (!scroller || !cursorEl) return;

    const scrollerRect = scroller.getBoundingClientRect();
    const cursorRect = cursorEl.getBoundingClientRect();
    if (scrollerRect.height <= 0 || cursorRect.height <= 0) return;

    const relTop = cursorRect.top - scrollerRect.top;
    const relBottom = cursorRect.bottom - scrollerRect.top;
    const comfortTop = scrollerRect.height * 0.16;
    const comfortBottom = scrollerRect.height * 0.68;

    if (relTop < comfortTop || relBottom > comfortBottom) {
      const targetScrollTop = Math.max(
        0,
        scroller.scrollTop + relTop - scrollerRect.height * 0.25
      );
      if (Math.abs(targetScrollTop - lastScrolledTopRef.current) > 12) {
        lastScrolledTopRef.current = targetScrollTop;
        scroller.scrollTo({
          top: targetScrollTop,
          behavior: 'smooth',
        });
      }
    }
  }, []);

  const positionCursorToStepIndex = useCallback(
    (targetIdx: number, allowScroll: boolean = true) => {
      const osmd = osmdInstanceRef.current;
      const steps = stepsRef.current;
      if (!osmd || !osmd.cursor || steps.length === 0 || !isReadyRef.current) return;

      const clampedIdx = Math.max(0, Math.min(steps.length - 1, targetIdx));
      const prevIdx = currentStepIdxRef.current;
      const cursor = osmd.cursor;

      if (prevIdx === clampedIdx && !cursor.Hidden) {
        return;
      }

      if (prevIdx >= 0 && clampedIdx === prevIdx + 1) {
        cursor.next();
      } else if (prevIdx >= 0 && clampedIdx > prevIdx && clampedIdx - prevIdx <= 24) {
        for (let i = prevIdx; i < clampedIdx; i++) {
          cursor.next();
        }
      } else {
        cursor.reset();
        for (let i = 0; i < clampedIdx; i++) {
          cursor.next();
        }
      }

      if (cursor.Hidden) {
        cursor.show();
      }
      cursor.update();

      currentStepIdxRef.current = clampedIdx;
      updateMeasureBadge(steps[clampedIdx].measureIndex);

      if (allowScroll) {
        scrollCursorIntoView(cursor.cursorElement);
      }
    },
    [scrollCursorIntoView, updateMeasureBadge]
  );

  const syncCursorToTimeMs = useCallback(
    (timeMs: number) => {
      const steps = stepsRef.current;
      if (!isReadyRef.current || steps.length === 0) return;

      // Binary search for the latest step whose musical timestamp <= timeMs (+15ms frame tolerance)
      const targetTime = Math.max(0, timeMs) + 15;
      let lo = 0;
      let hi = steps.length - 1;
      let best = 0;

      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (steps[mid].timeMs <= targetTime) {
          best = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }

      if (best !== currentStepIdxRef.current) {
        positionCursorToStepIndex(best, true);
      }
    },
    [positionCursorToStepIndex]
  );

  // Register cursor sync callback for App.tsx's master playback renderLoop
  useEffect(() => {
    cursorSyncCallbackRef.current = syncCursorToTimeMs;
    return () => {
      if (cursorSyncCallbackRef.current === syncCursorToTimeMs) {
        cursorSyncCallbackRef.current = null;
      }
    };
  }, [cursorSyncCallbackRef, syncCursorToTimeMs]);

  // Apply zoom changes to existing OSMD instance
  useEffect(() => {
    const osmd = osmdInstanceRef.current;
    if (!osmd || !isReadyRef.current) return;
    try {
      osmd.Zoom = zoom;
      osmd.render();
      const savedIdx = Math.max(0, currentStepIdxRef.current);
      currentStepIdxRef.current = -1;
      positionCursorToStepIndex(savedIdx, false);
    } catch (err: any) {
      console.warn('[SheetMusicViewer] Zoom render warning:', err?.message);
    }
  }, [zoom, positionCursorToStepIndex]);

  // Load and render MusicXML when musicXmlUrl changes
  useEffect(() => {
    if (!musicXmlUrl) {
      isReadyRef.current = false;
      stepsRef.current = [];
      currentStepIdxRef.current = -1;
      setTotalMeasures(0);
      setLoadError(null);
      setIsLoading(false);
      return;
    }

    const mountEl = osmdMountRef.current;
    if (!mountEl) return;

    let cancelled = false;
    isReadyRef.current = false;
    stepsRef.current = [];
    currentStepIdxRef.current = -1;
    lastScrolledTopRef.current = -1;
    setIsLoading(true);
    setLoadError(null);

    const buildCursorTimeline = (osmd: OpenSheetMusicDisplay): TimelineStep[] => {
      const steps: TimelineStep[] = [];
      if (!osmd.cursor) return steps;

      osmd.cursor.reset();
      const defaultTempo =
        osmd.Sheet?.DefaultStartTempoInBpm && osmd.Sheet.DefaultStartTempoInBpm > 0
          ? osmd.Sheet.DefaultStartTempoInBpm
          : fallbackBpm || 120;

      let elapsedMs = 0;
      let prevWhole: number | null = null;
      let maxIterGuard = 0;

      while (osmd.cursor.Iterator && !osmd.cursor.Iterator.EndReached && maxIterGuard < 100000) {
        maxIterGuard++;
        const iter = osmd.cursor.Iterator;
        const enrolled = iter.CurrentEnrolledTimestamp ?? iter.currentTimeStamp;
        const currWhole: number = enrolled ? enrolled.RealValue : prevWhole ?? 0;
        const bpm = iter.CurrentBpm && iter.CurrentBpm > 0 ? iter.CurrentBpm : defaultTempo;

        if (prevWhole !== null && currWhole > prevWhole) {
          elapsedMs += (currWhole - prevWhole) * 4 * (60000 / bpm);
        } else if (prevWhole === null && currWhole > 0) {
          elapsedMs += currWhole * 4 * (60000 / bpm);
        }

        steps.push({
          timeMs: elapsedMs,
          measureIndex: iter.CurrentMeasureIndex ?? 0,
        });

        prevWhole = currWhole;
        osmd.cursor.next();
      }

      osmd.cursor.reset();
      return steps;
    };

    const loadAndRender = async () => {
      try {
        let payload = payloadCacheRef.current.get(musicXmlUrl);
        if (!payload) {
          const isApiRoute = musicXmlUrl.startsWith('/');
          const res = isApiRoute ? await authFetch(musicXmlUrl) : await fetch(musicXmlUrl);
          if (!res.ok) {
            throw new Error(`HTTP ${res.status} loading score`);
          }
          const contentType = (res.headers.get('content-type') || '').toLowerCase();
          const ab = await res.arrayBuffer();
          const bytes = new Uint8Array(ab);
          const isZipMxl =
            (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b) ||
            (contentType.includes('musicxml') && !contentType.includes('xml'));

          payload = isZipMxl
            ? new Blob([ab], { type: 'application/vnd.recordare.musicxml' })
            : new TextDecoder('utf-8').decode(bytes);

          if (payloadCacheRef.current.size > 12) {
            payloadCacheRef.current.clear();
          }
          payloadCacheRef.current.set(musicXmlUrl, payload);
        }

        if (cancelled) return;

        // Clean any prior OSMD instance
        if (osmdInstanceRef.current) {
          try {
            osmdInstanceRef.current.clear();
          } catch (_) {}
          osmdInstanceRef.current = null;
        }
        mountEl.innerHTML = '';

        const osmd = new OpenSheetMusicDisplay(mountEl, {
          autoResize: true,
          backend: 'svg',
          drawingParameters: 'compacttight',
          drawTitle: false,
          drawSubtitle: false,
          drawComposer: false,
          drawCredits: false,
          followCursor: false,
          disableCursor: false,
          pageBackgroundColor: '#faf8f3',
          cursorsOptions: [
            {
              type: CursorType.Standard,
              color: '#c5a059',
              alpha: 0.45,
              follow: false,
            },
          ],
          onRender: () => {
            if (isInternalRenderRef.current || cancelled || !isReadyRef.current) return;
            const idxToRestore = Math.max(0, currentStepIdxRef.current);
            currentStepIdxRef.current = -1;
            positionCursorToStepIndex(idxToRestore, false);
          },
        });

        osmdInstanceRef.current = osmd;
        osmd.Zoom = zoom;

        await osmd.load(payload);
        if (cancelled) return;

        isInternalRenderRef.current = true;
        try {
          osmd.render();
        } finally {
          isInternalRenderRef.current = false;
        }

        if (cancelled) return;

        const steps = buildCursorTimeline(osmd);
        stepsRef.current = steps;
        const measureCount = osmd.Sheet?.SourceMeasures?.length || 0;
        setTotalMeasures(measureCount);

        isReadyRef.current = true;
        if (osmd.cursor && steps.length > 0) {
          osmd.cursor.show();
          osmd.cursor.update();
          syncCursorToTimeMs(currentTimeMsRef.current);
        }
        setIsLoading(false);
      } catch (err: any) {
        if (cancelled) return;
        console.error('[SheetMusicViewer] OSMD render error:', err?.message);
        setLoadError('Unable to render sheet music score.');
        setIsLoading(false);
      }
    };

    void loadAndRender();

    return () => {
      cancelled = true;
      isReadyRef.current = false;
      if (osmdInstanceRef.current) {
        try {
          osmdInstanceRef.current.clear();
        } catch (_) {}
        osmdInstanceRef.current = null;
      }
    };
  }, [musicXmlUrl, fallbackBpm, currentTimeMsRef, positionCursorToStepIndex, syncCursorToTimeMs]);

  const containerHeightClasses = isFullscreen
    ? 'flex-1 min-h-0'
    : 'h-[clamp(440px,64dvh,680px)] sm:h-[clamp(520px,68dvh,780px)] lg:h-[clamp(660px,calc(100dvh-210px),1000px)]';

  if (!musicXmlUrl) {
    if (sheetMusicPdfUrl) {
      return (
        <div className={`${containerHeightClasses} relative w-full bg-[#0a0a0d] overflow-hidden flex flex-col items-center justify-center p-6 text-center gap-3.5`}>
          <div className="w-12 h-12 rounded-2xl bg-[#16161c] border border-[#c5a059]/25 flex items-center justify-center text-[#c5a059]">
            <FileText className="w-6 h-6" />
          </div>
          <p className="text-sm font-sans text-[#ede8df] leading-relaxed max-w-md">
            Interactive MusicXML score is unavailable for this older recording. You can still view its PDF sheet music.
          </p>
          <a
            href={sheetMusicPdfUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[40px] px-4 py-2 rounded-full bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] text-xs font-sans font-semibold flex items-center gap-2 transition-colors shadow-lg"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Open Sheet Music PDF</span>
          </a>
        </div>
      );
    }

    return (
      <div className={`${containerHeightClasses} relative w-full bg-[#0a0a0d] overflow-hidden flex flex-col items-center justify-center p-6 text-center gap-3.5`}>
        <div className="w-12 h-12 rounded-2xl bg-[#16161c] border border-[#c5a059]/25 flex items-center justify-center text-[#c5a059]">
          <FileText className="w-6 h-6" />
        </div>
        <p className="text-sm font-sans text-[#ede8df] leading-relaxed max-w-md">
          Transcribe a song to generate its sheet music.
        </p>
      </div>
    );
  }

  return (
    <div className={`${containerHeightClasses} relative w-full bg-[#faf8f3] flex flex-col`}>
      {/* Compact Score Toolbar */}
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-[#121216] border-b border-white/[0.08] text-xs font-sans text-[#ede8df] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span
            ref={measureBadgeRef}
            className="px-2 py-0.5 rounded bg-[#c5a059]/15 border border-[#c5a059]/30 text-[#e7c98e] font-medium font-tabular whitespace-nowrap"
          >
            Measure 1
          </span>
          {totalMeasures > 0 && (
            <span className="text-[11px] text-[#858076] font-tabular hidden sm:inline">
              of {totalMeasures}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              hasManualZoomRef.current = true;
              setZoom((z) => Math.max(0.5, Math.round((z - 0.1) * 100) / 100));
            }}
            disabled={zoom <= 0.5}
            title="Zoom out score"
            aria-label="Zoom out score"
            className="p-1.5 rounded bg-[#1b1b22] hover:bg-[#25252f] border border-white/[0.08] text-[#ede8df] disabled:opacity-40 cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              hasManualZoomRef.current = false;
              setZoom(getResponsiveDefaultZoom());
            }}
            title="Reset score zoom to fit"
            aria-label="Reset score zoom"
            className="text-[11px] text-[#c9c4b9] hover:text-[#f5f2ec] font-tabular w-10 text-center cursor-pointer"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => {
              hasManualZoomRef.current = true;
              setZoom((z) => Math.min(1.4, Math.round((z + 0.1) * 100) / 100));
            }}
            disabled={zoom >= 1.4}
            title="Zoom in score"
            aria-label="Zoom in score"
            className="p-1.5 rounded bg-[#1b1b22] hover:bg-[#25252f] border border-white/[0.08] text-[#ede8df] disabled:opacity-40 cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>

          {sheetMusicPdfUrl && (
            <a
              href={sheetMusicPdfUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="ml-1 flex min-h-[28px] px-2.5 py-1 rounded-full bg-[#1a1a21] hover:bg-[#25252f] border border-[#c5a059]/35 text-[#d8ba7f] hover:text-[#f5f2ec] text-[11px] font-medium items-center gap-1 transition-colors whitespace-nowrap"
            >
              <ExternalLink className="w-3 h-3 text-[#c5a059]" />
              <span>PDF</span>
            </a>
          )}
        </div>
      </div>

      {/* Scrollable OSMD Score Canvas */}
      <div
        ref={scrollContainerRef}
        className="relative flex-1 min-h-0 min-w-0 w-full overflow-y-auto overflow-x-auto bg-[#faf8f3] px-2 sm:px-5 py-4"
        aria-label={`${songTitle} Sheet Music`}
      >
        {isLoading && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-[#faf8f3]/90 text-[#27272a] gap-2">
            <RefreshCw className="w-5 h-5 animate-spin text-[#b08a42]" />
            <span className="text-xs font-sans font-medium">Rendering sheet music...</span>
          </div>
        )}

        {loadError && !isLoading && (
          <div className="flex flex-col items-center justify-center h-full min-h-[180px] p-6 text-center gap-3">
            <p className="text-sm font-sans text-[#3f3f46]">{loadError}</p>
            {sheetMusicPdfUrl && (
              <a
                href={sheetMusicPdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[38px] px-4 py-2 rounded-full bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] text-xs font-sans font-semibold flex items-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open Sheet Music PDF</span>
              </a>
            )}
          </div>
        )}

        <div ref={osmdMountRef} className="w-full pb-6" />
      </div>
    </div>
  );
};
