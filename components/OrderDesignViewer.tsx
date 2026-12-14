import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Loader2, MessageCircle, X } from 'lucide-react';
import { TextileDesign } from '../types';
import { API_BASE_URL, designsApi } from '../services/api';
import { ShareDialog } from './ShareDialog';

export interface OrderDesignSlide {
  key: string;
  designId?: string;
  name: string;
  code?: string;
  image: string;
  quantity: number;
  fabric?: string;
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

function asShareDesign(slide: OrderDesignSlide, raw: any, position: number): TextileDesign {
  const record = raw && typeof raw === 'object' ? raw : {};
  const created = typeof record.createdAt === 'number'
    ? record.createdAt
    : Date.parse(String(record.createdAt || '')) || Date.now();
  return {
    id: String(record.id || slide.designId || `order-line-${position}`),
    name: String(record.name || slide.name || 'Design'),
    image: String(record.image || slide.image || ''),
    imageThumb: record.imageThumb,
    imageFull: record.imageFull,
    designCode: record.designCode || slide.code,
    fabric: String(record.fabric || slide.fabric || ''),
    description: String(record.description || ''),
    basePrice: Number(record.basePrice ?? record.retailPrice ?? 0) || 0,
    retailPrice: Number(record.retailPrice ?? record.basePrice ?? 0) || 0,
    wholesalePrice: Number(record.wholesalePrice ?? 0) || 0,
    additionalPrices: Array.isArray(record.additionalPrices) ? record.additionalPrices : [],
    catalogueName: record.catalogueName || record.catalogue?.name || '',
    catalogueId: record.catalogueId || record.catalogue?.id,
    createdAt: created,
    aiModels: Array.isArray(record.aiModels) ? record.aiModels : undefined,
    firmName: record.firmName || record.user?.firmName
  };
}

export const OrderDesignViewer: React.FC<Props> = ({ slides, index, onIndexChange, onClose, firmName }) => {
  const slide = slides[index];
  const startX = useRef<number | null>(null);
  const startY = useRef<number | null>(null);
  const [sending, setSending] = useState(false);
  const [shareDesigns, setShareDesigns] = useState<TextileDesign[] | null>(null);

  const go = (delta: number) => {
    const next = Math.min(slides.length - 1, Math.max(0, index + delta));
    if (next !== index) onIndexChange(next);
  };

  useEffect(() => {
    const urls = [index - 1, index, index + 1, index + 2]
      .map(position => slides[position])
      .filter(Boolean)
      .map(viewSrc)
      .filter(Boolean);
    for (const src of urls) {
      const img = new Image();
      img.src = src;
    }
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

  const shareOnWhatsApp = async () => {
    if (sending || shareDesigns) return;
    const orderSlides = slides.filter(item => item.designId || item.image);
    if (!orderSlides.length) {
      alert('This order has no designs to send.');
      return;
    }
    setSending(true);
    try {
      const designs = await Promise.all(orderSlides.map(async (item, position) => {
        if (!item.designId) return asShareDesign(item, null, position);
        try {
          const fetched = await designsApi.getById(item.designId);
          return asShareDesign(item, fetched, position);
        } catch {
          return asShareDesign(item, null, position);
        }
      }));
      setShareDesigns(designs);
    } catch (error: any) {
      alert(error?.message || 'Could not open the WhatsApp details.');
    } finally {
      setSending(false);
    }
  };

  if (!slide) return null;
  const src = viewSrc(slide);

  return (
    <div className="fixed inset-0 z-[120] bg-black flex flex-col" role="dialog" aria-modal="true" aria-label="Order designs">
      <div className="flex items-center justify-between gap-2 px-3 py-3 text-white">
        <button
          type="button"
          onClick={() => void shareOnWhatsApp()}
          disabled={sending}
          className="inline-flex items-center gap-2 rounded-full bg-green-600 px-3 py-2 text-xs font-black uppercase disabled:opacity-60"
        >
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <MessageCircle className="w-4 h-4" />}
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
          <img src={src} alt={slide.name} className="max-h-full max-w-full object-contain select-none" draggable={false} />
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
