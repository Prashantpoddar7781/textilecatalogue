import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, MessageCircle, X } from 'lucide-react';
import { AdditionalPrice, TextileDesign } from '../types';
import { API_BASE_URL } from '../services/api';
import { loadImageForCanvas } from '../services/designMedia';
import { ShareDialog } from './ShareDialog';

export interface OrderDesignSlide {
  key: string;
  designId?: string;
  name: string;
  code?: string;
  image: string;
  imageFull?: string;
  quantity: number;
  fabric?: string;
  description?: string;
  catalogueName?: string;
  catalogueId?: string;
  basePrice?: number | null;
  retailPrice?: number | null;
  wholesalePrice?: number | null;
  additionalPrices?: AdditionalPrice[];
}

interface Props {
  slides: OrderDesignSlide[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  firmName?: string;
}

const SWIPE_MIN = 48;

function viewSrc(slide: OrderDesignSlide) {
  if (slide.image) return slide.image;
  if (slide.designId) return `${API_BASE_URL}/designs/${slide.designId}/media/thumb`;
  return '';
}

function asShareDesign(slide: OrderDesignSlide, position: number): TextileDesign {
  const thumb = slide.image || '';
  const full = slide.imageFull && slide.imageFull !== thumb ? slide.imageFull : '';
  return {
    id: String(slide.designId || `order-line-${position}`),
    name: slide.name || 'Design',
    image: thumb,
    imageThumb: thumb || undefined,
    imageFull: full || undefined,
    designCode: slide.code,
    fabric: slide.fabric || '',
    description: slide.description || '',
    basePrice: Number(slide.basePrice ?? slide.retailPrice ?? 0) || 0,
    retailPrice: Number(slide.retailPrice ?? slide.basePrice ?? 0) || 0,
    wholesalePrice: Number(slide.wholesalePrice ?? 0) || 0,
    additionalPrices: slide.additionalPrices || [],
    catalogueName: slide.catalogueName || '',
    catalogueId: slide.catalogueId,
    createdAt: Date.now()
  };
}

export const OrderDesignViewer: React.FC<Props> = ({ slides, index, onIndexChange, onClose, firmName }) => {
  const slide = slides[index];
  const startX = useRef<number | null>(null);
  const startY = useRef<number | null>(null);
  const [shareDesigns, setShareDesigns] = useState<TextileDesign[] | null>(null);
  const [fullReady, setFullReady] = useState(false);
  const [showFull, setShowFull] = useState(false);

  const go = (delta: number) => {
    const next = Math.min(slides.length - 1, Math.max(0, index + delta));
    if (next !== index) onIndexChange(next);
  };

  useEffect(() => {
    setFullReady(false);
    setShowFull(false);
  }, [slide?.key]);

  useEffect(() => {
    const item = slides[index];
    if (!item) return;
    let cancelled = false;
    const thumb = viewSrc(item);
    const warm = thumb
      ? loadImageForCanvas(thumb, item.designId, { thumbOnly: true }).catch(() => undefined)
      : Promise.resolve(undefined);
    void warm.then(() => {
      if (!cancelled) setShowFull(true);
    });
    [index - 1, index + 1].forEach(position => {
      const nearby = slides[position];
      const nearbyThumb = nearby ? viewSrc(nearby) : '';
      if (!nearbyThumb) return;
      const img = new Image();
      img.decoding = 'async';
      img.src = nearbyThumb;
    });
    return () => {
      cancelled = true;
    };
  }, [index, slides]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (shareDesigns) return;
      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowLeft') go(-1);
      if (event.key === 'ArrowRight') go(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const onPointerStart = (clientX: number, clientY: number) => {
    startX.current = clientX;
    startY.current = clientY;
  };

  const onPointerEnd = (clientX: number, clientY: number) => {
    if (startX.current == null || startY.current == null) return;
    const dx = clientX - startX.current;
    const dy = clientY - startY.current;
    startX.current = null;
    startY.current = null;
    if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < Math.abs(dy)) return;
    go(dx < 0 ? 1 : -1);
  };

  const shareOnWhatsApp = () => {
    if (shareDesigns) return;
    const orderSlides = slides.filter(item => item.designId || item.image);
    if (!orderSlides.length) {
      alert('This order has no designs to send.');
      return;
    }
    setShareDesigns(orderSlides.map(asShareDesign));
  };

  if (!slide) return null;
  const src = viewSrc(slide);

  return (
    <div className="fixed inset-0 z-[120] bg-black flex flex-col" role="dialog" aria-modal="true" aria-label="Order designs">
      <div className="flex items-center justify-between gap-2 px-3 py-3 text-white">
        <button
          type="button"
          onClick={shareOnWhatsApp}
          className="inline-flex items-center gap-2 rounded-full bg-green-600 px-3 py-2 text-xs font-black uppercase"
        >
          <MessageCircle className="w-4 h-4" />
          WhatsApp ({slides.length})
        </button>
        <p className="text-sm font-bold">{index + 1} / {slides.length}</p>
        <button type="button" onClick={onClose} className="p-2 rounded-full bg-white/15" aria-label="Close">
          <X className="w-5 h-5" />
        </button>
      </div>

      <div
        className="relative flex-1 min-h-0 flex items-center justify-center px-2"
        onTouchStart={event => onPointerStart(event.touches[0].clientX, event.touches[0].clientY)}
        onTouchEnd={event => onPointerEnd(event.changedTouches[0].clientX, event.changedTouches[0].clientY)}
        onMouseDown={event => onPointerStart(event.clientX, event.clientY)}
        onMouseUp={event => onPointerEnd(event.clientX, event.clientY)}
      >
        {index > 0 && (
          <button type="button" onClick={() => go(-1)} className="absolute left-2 z-10 p-2 rounded-full bg-black/40 text-white" aria-label="Previous design">
            <ChevronLeft className="w-7 h-7" />
          </button>
        )}
        {src ? (
          <div className="relative max-h-full max-w-full">
            <img src={src} alt={slide.name} className="max-h-full max-w-full object-contain select-none" draggable={false} decoding="async" />
            {showFull && !shareDesigns && slide.imageFull && slide.imageFull !== src && (
              <img
                src={slide.imageFull}
                alt=""
                className={`absolute inset-0 m-auto max-h-full max-w-full object-contain select-none transition-opacity duration-150 ${fullReady ? 'opacity-100' : 'opacity-0'}`}
                draggable={false}
                decoding="async"
                onLoad={() => setFullReady(true)}
              />
            )}
          </div>
        ) : (
          <p className="text-white/70 text-sm">No photo for this design</p>
        )}
        {index < slides.length - 1 && (
          <button type="button" onClick={() => go(1)} className="absolute right-2 z-10 p-2 rounded-full bg-black/40 text-white" aria-label="Next design">
            <ChevronRight className="w-7 h-7" />
          </button>
        )}
      </div>

      <div className="px-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-3 text-white">
        <p className="text-base font-black break-words">{slide.name}</p>
        {slide.code && <p className="text-xs font-semibold text-white/70">{slide.code}</p>}
        <p className="text-xs font-semibold text-white/70">
          Qty {slide.quantity}{slide.fabric ? ` · ${slide.fabric}` : ''}
        </p>
        <p className="mt-1 text-[11px] text-white/50">Swipe for the next design in this order</p>
      </div>
      {shareDesigns && createPortal(
        <ShareDialog
          selectedDesigns={shareDesigns}
          userFirmName={firmName}
          onClose={() => setShareDesigns(null)}
        />,
        document.body
      )}
    </div>
  );
};
