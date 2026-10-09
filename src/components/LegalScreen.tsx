import React, { useState, useEffect, useCallback } from 'react';
import { X, RotateCcw, FileText } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { BRAND } from '../config/brand';

export type LegalDocSlug = 'terms' | 'privacy' | 'refunds';

export interface LegalScreenProps {
  isOpen: boolean;
  initialSlug?: LegalDocSlug;
  onClose: () => void;
}

interface LegalDocData {
  title: string;
  body: string;
  updated_at: string;
}

const TABS: { slug: LegalDocSlug; label: string }[] = [
  { slug: 'terms', label: 'Terms' },
  { slug: 'privacy', label: 'Privacy' },
  { slug: 'refunds', label: 'Refunds' },
];

function renderFormattedText(text: string): React.ReactNode[] {
  const replaced = text
    .replaceAll('{{APP_NAME}}', BRAND.appName)
    .replaceAll('{{SUPPORT_EMAIL}}', BRAND.supportEmail)
    .replaceAll('{{GOVERNING_LAW}}', BRAND.governingLaw);

  const parts = replaced.split(/(\*\*.*?\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={i} className="font-semibold text-[#f5f2ec]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

function renderMarkdown(rawBody: string): React.ReactNode[] {
  const blocks: React.ReactNode[] = [];
  const lines = rawBody.split('\n');
  let currentBulletList: string[] = [];

  const flushBullets = () => {
    if (currentBulletList.length > 0) {
      const listKey = `ul-${blocks.length}`;
      blocks.push(
        <ul key={listKey} className="list-disc pl-5 my-3 space-y-2 text-sm sm:text-base text-[#c9c4b9]">
          {currentBulletList.map((bullet, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderFormattedText(bullet)}
            </li>
          ))}
        </ul>
      );
      currentBulletList = [];
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) {
      flushBullets();
      continue;
    }

    if (line.startsWith('## ')) {
      flushBullets();
      const headingText = line.slice(3).trim();
      blocks.push(
        <h3 key={`h-${i}`} className="font-editorial text-lg sm:text-xl text-[#f5f2ec] font-normal mt-7 mb-2 tracking-wide">
          {renderFormattedText(headingText)}
        </h3>
      );
    } else if (line.startsWith('- ')) {
      const bulletText = line.slice(2).trim();
      currentBulletList.push(bulletText);
    } else {
      flushBullets();
      blocks.push(
        <p key={`p-${i}`} className="text-sm sm:text-base text-[#c9c4b9] leading-relaxed my-3">
          {renderFormattedText(line)}
        </p>
      );
    }
  }
  flushBullets();

  return blocks;
}

function formatDate(isoString?: string): string {
  if (!isoString) return '';
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return isoString;
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  } catch {
    return isoString;
  }
}

export const LegalScreen: React.FC<LegalScreenProps> = ({
  isOpen,
  initialSlug = 'terms',
  onClose,
}) => {
  const [activeSlug, setActiveSlug] = useState<LegalDocSlug>(initialSlug);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [docsCache, setDocsCache] = useState<Partial<Record<LegalDocSlug, LegalDocData>>>({});

  // Reset tab to initialSlug whenever opened with a new one
  useEffect(() => {
    if (isOpen) {
      setActiveSlug(initialSlug || 'terms');
    }
  }, [isOpen, initialSlug]);

  // Lock background scroll when open
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') onClose();
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => {
        document.body.style.overflow = '';
        window.removeEventListener('keydown', handleKeyDown);
      };
    } else {
      document.body.style.overflow = '';
    }
  }, [isOpen, onClose]);

  const fetchDocument = useCallback(async (slug: LegalDocSlug, force = false) => {
    if (!force && docsCache[slug]) {
      setErrorMessage(null);
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    try {
      const { data, error } = await supabase
        .from('legal_documents')
        .select('title, body, updated_at')
        .eq('slug', slug)
        .maybeSingle();

      if (error || !data) {
        throw error || new Error('Document not found');
      }

      setDocsCache(prev => ({
        ...prev,
        [slug]: {
          title: data.title,
          body: data.body,
          updated_at: data.updated_at,
        },
      }));
    } catch {
      setErrorMessage("We couldn't load this page.");
    } finally {
      setIsLoading(false);
    }
  }, [docsCache]);

  useEffect(() => {
    if (isOpen) {
      fetchDocument(activeSlug);
    }
  }, [isOpen, activeSlug, fetchDocument]);

  if (!isOpen) return null;

  const currentDoc = docsCache[activeSlug];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Legal documents"
      className="fixed inset-0 z-[57] bg-[#09090b] text-[#ede8df] flex flex-col animate-fadeIn motion-reduce:animate-none"
    >
      {/* Top Header */}
      <div className="w-full border-b border-white/[0.06] bg-[#09090b]/95 backdrop-blur-md sticky top-0 z-10">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 flex items-center justify-between h-16">
          <div className="flex items-center gap-2.5">
            <FileText className="w-5 h-5 text-[#c5a059]" />
            <h2 className="font-editorial text-xl sm:text-2xl text-[#f5f2ec] font-normal tracking-wide">
              Legal
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] p-2 text-[#858076] hover:text-[#f5f2ec] hover:bg-white/[0.05] rounded-md transition-colors cursor-pointer flex items-center justify-center"
            aria-label="Close legal documents"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="max-w-3xl mx-auto px-4 sm:px-6 flex items-center gap-1">
          {TABS.map(tab => {
            const isActive = activeSlug === tab.slug;
            return (
              <button
                key={tab.slug}
                type="button"
                onClick={() => setActiveSlug(tab.slug)}
                className={`min-h-[44px] px-4 py-2.5 text-xs sm:text-sm font-sans font-medium transition-all cursor-pointer relative border-b-2 flex items-center justify-center ${
                  isActive
                    ? 'text-[#f5f2ec] border-[#c5a059] bg-[#c5a059]/5'
                    : 'text-[#858076] border-transparent hover:text-[#ede8df] hover:border-white/[0.1]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-8">
        <div className="max-w-3xl mx-auto">
          {isLoading && !currentDoc ? (
            <div className="flex flex-col gap-4 animate-pulse pt-2">
              <div className="h-8 bg-white/[0.08] rounded w-64 mb-1" />
              <div className="h-4 bg-white/[0.04] rounded w-36 mb-6" />
              <div className="h-4 bg-white/[0.06] rounded w-full" />
              <div className="h-4 bg-white/[0.06] rounded w-5/6" />
              <div className="h-4 bg-white/[0.04] rounded w-4/6 mb-4" />
              <div className="h-6 bg-white/[0.08] rounded w-48 mt-4 mb-2" />
              <div className="h-4 bg-white/[0.06] rounded w-full" />
              <div className="h-4 bg-white/[0.06] rounded w-11/12" />
            </div>
          ) : errorMessage ? (
            <div className="py-16 flex flex-col items-center justify-center text-center gap-4">
              <p className="text-sm sm:text-base text-[#d8a8ad] font-sans">
                {errorMessage}
              </p>
              <button
                type="button"
                onClick={() => fetchDocument(activeSlug, true)}
                className="min-h-[44px] px-5 py-2.5 bg-[#1a1a22] hover:bg-[#252532] border border-white/[0.1] text-[#ede8df] hover:text-[#f5f2ec] text-xs font-sans rounded-md transition-all cursor-pointer flex items-center gap-2"
              >
                <RotateCcw className="w-3.5 h-3.5 text-[#c5a059]" />
                <span>Retry</span>
              </button>
            </div>
          ) : currentDoc ? (
            <article className="animate-fadeIn">
              <header className="border-b border-white/[0.06] pb-5 mb-6">
                <h1 className="font-editorial text-2xl sm:text-3xl md:text-4xl text-[#f5f2ec] font-normal tracking-wide">
                  {currentDoc.title}
                </h1>
                {currentDoc.updated_at && (
                  <p className="text-xs sm:text-sm font-sans text-[#858076] mt-2">
                    Last updated {formatDate(currentDoc.updated_at)}
                  </p>
                )}
              </header>

              <div className="legal-doc-content text-[#c9c4b9]">
                {renderMarkdown(currentDoc.body)}
              </div>
            </article>
          ) : null}
        </div>
      </div>
    </div>
  );
};
