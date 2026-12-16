import React, { useRef, useState } from 'react';
import { Camera, ImagePlus, Loader2, X } from 'lucide-react';
import { TextileDesign } from '../types';
import { designsApi } from '../services/api';

interface PhotoMatch {
  id: string;
  name: string;
  designCode: string;
  fabric: string;
  description: string;
  color: string;
  imageThumb: string;
  catalogueId: string;
  catalogueName: string;
  basePrice: number;
  score: number;
}

async function fileToSearchJpeg(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    const maxEdge = 640;
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not read this photo');
    ctx.drawImage(bitmap, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', 0.82);
  } finally {
    if (typeof bitmap.close === 'function') bitmap.close();
  }
}

function asDesign(match: PhotoMatch): TextileDesign {
  return {
    id: match.id,
    name: match.name || 'Design',
    image: match.imageThumb || '',
    imageThumb: match.imageThumb || undefined,
    designCode: match.designCode || undefined,
    fabric: match.fabric || '',
    description: match.description || '',
    color: match.color || undefined,
    catalogueId: match.catalogueId || undefined,
    catalogueName: match.catalogueName || undefined,
    basePrice: match.basePrice || 0,
    wholesalePrice: match.basePrice || 0,
    retailPrice: match.basePrice || 0,
    createdAt: Date.now()
  };
}

export const PhotoDesignSearchButton: React.FC<{
  onOpenDesign: (design: TextileDesign) => void;
}> = ({ onOpenDesign }) => {
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [matches, setMatches] = useState<PhotoMatch[]>([]);
  const [pending, setPending] = useState(0);
  const [note, setNote] = useState('');
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  const close = () => {
    if (searching) return;
    setOpen(false);
  };

  const searchFile = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setNote('Choose a photo.');
      return;
    }
    setSearching(true);
    setNote('');
    setMatches([]);
    try {
      const image = await fileToSearchJpeg(file);
      const result = await designsApi.searchByPhoto(image);
      setMatches(result.matches || []);
      setPending(result.pending || 0);
      if (!result.matches?.length) {
        setNote(result.pending
          ? 'No close design yet. Older designs are still being indexed, so try this photo again in a little while.'
          : 'No saved design looks like this photo.');
      }
    } catch (error: any) {
      setNote(error?.message || 'Could not search this photo.');
    } finally {
      setSearching(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="absolute right-2 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-xl text-gray-500 hover:bg-white hover:text-indigo-600"
        aria-label="Search by photo"
        title="Search by photo"
      >
        <Camera className="h-4 w-4" />
      </button>
      {open && (
        <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/40 p-3 sm:items-center" role="dialog" aria-modal="true" aria-label="Search by photo">
          <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-4 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-black text-gray-900">Find a design from a photo</h2>
                <p className="mt-1 text-xs text-gray-500">
                  Take a photo of the design, or choose one. The closest saved designs show their name, catalogue and other details.
                </p>
              </div>
              <button type="button" onClick={close} className="rounded-full p-2 text-gray-500 hover:bg-gray-100" aria-label="Close">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={searching}
                onClick={() => cameraRef.current?.click()}
                className="flex items-center justify-center gap-2 rounded-2xl bg-gray-900 py-3 text-sm font-bold text-white disabled:opacity-50"
              >
                <Camera className="h-4 w-4" />
                Take photo
              </button>
              <button
                type="button"
                disabled={searching}
                onClick={() => galleryRef.current?.click()}
                className="flex items-center justify-center gap-2 rounded-2xl border border-gray-200 bg-white py-3 text-sm font-bold text-gray-800 disabled:opacity-50"
              >
                <ImagePlus className="h-4 w-4" />
                Choose photo
              </button>
            </div>
            <input
              ref={cameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                void searchFile(file);
              }}
            />
            <input
              ref={galleryRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                void searchFile(file);
              }}
            />
            {searching && (
              <p className="mt-4 flex items-center gap-2 text-sm font-semibold text-indigo-700">
                <Loader2 className="h-4 w-4 animate-spin" />
                Looking through your designs…
              </p>
            )}
            {note && !searching && <p className="mt-4 text-sm text-gray-600">{note}</p>}
            {!!matches.length && (
              <div className="mt-4 space-y-2">
                {matches.map((match, index) => (
                  <button
                    key={match.id}
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onOpenDesign(asDesign(match));
                    }}
                    className="flex w-full items-center gap-3 rounded-2xl border border-gray-100 bg-gray-50 p-2 text-left hover:border-indigo-200"
                  >
                    {match.imageThumb ? (
                      <img src={match.imageThumb} alt="" className="h-16 w-16 rounded-xl object-cover" />
                    ) : (
                      <div className="flex h-16 w-16 items-center justify-center rounded-xl bg-gray-200 text-[10px] font-bold text-gray-500">No photo</div>
                    )}
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-black text-gray-900">
                        {index === 0 ? 'Closest · ' : ''}{match.name}
                      </span>
                      {match.catalogueName && (
                        <span className="block truncate text-xs font-semibold text-indigo-700">Catalogue: {match.catalogueName}</span>
                      )}
                      <span className="block truncate text-xs text-gray-600">
                        {[match.fabric && `Fabric: ${match.fabric}`, match.designCode && `Code: ${match.designCode}`, match.color && match.color].filter(Boolean).join(' · ')}
                      </span>
                      {match.description && <span className="block truncate text-xs text-gray-500">{match.description}</span>}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};
