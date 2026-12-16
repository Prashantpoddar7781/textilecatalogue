import { jsPDF } from 'jspdf';
import { Order } from '../types';
import { downloadBlob, isNativeAndroid, shareFileNative } from './nativeApp';

export interface OrderSummaryLine {
  designId?: string | null;
  designCode?: string | null;
  designName?: string | null;
  fabric?: string | null;
  catalogueName?: string | null;
  image?: string | null;
  quantity: number;
  basePrice?: number | null;
  remarks?: string | null;
}

export interface OrderSummaryPdfInput {
  customerName: string;
  orderNumber?: string | null;
  createdAt?: string | null;
  orderDate?: string | null;
  expectedDate?: string | null;
  firmName?: string | null;
  agentName?: string | null;
  transportName?: string | null;
  haste?: string | null;
  station?: string | null;
  priceCategory?: string | null;
  discountRate?: number | null;
  shippingCharge?: number | null;
  remarks?: string | null;
  orderLines: OrderSummaryLine[];
}

const formatMoney = (value: number) =>
  `Rs. ${value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const formatDateOnly = (value?: string | null) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-IN');
};

const fileCustomer = (value: string) =>
  value.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Customer';

const fileDate = (value?: string | null) => {
  const parsed = value ? new Date(value) : new Date();
  const date = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  return `${dd}-${mm}-${date.getFullYear()}`;
};

const getPdfFileName = (input: OrderSummaryPdfInput) =>
  `${fileCustomer(input.customerName).slice(0, 60)} ${fileDate(input.orderDate || input.createdAt)}.pdf`;

function tryAddImage(doc: jsPDF, dataUrl: string | null | undefined, x: number, y: number, w: number, h: number) {
  if (!dataUrl?.startsWith('data:image')) return false;
  const format = dataUrl.includes('image/png') ? 'PNG' : 'JPEG';
  try {
    doc.addImage(dataUrl, format, x, y, w, h, undefined, 'FAST');
    return true;
  } catch {
    return false;
  }
}

async function withEmbeddedDesigns(input: OrderSummaryPdfInput): Promise<OrderSummaryPdfInput> {
  const { imageSrcToJpegDataUrl } = await import('./designMedia');
  const orderLines = await Promise.all(input.orderLines.map(async (line) => {
    const image = await imageSrcToJpegDataUrl(line.image, line.image ? undefined : line.designId, { maxEdge: 640 });
    return { ...line, image };
  }));
  return { ...input, orderLines };
}

export function buildOrderSummaryPdf(input: OrderSummaryPdfInput): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const margin = 12;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const contentWidth = pageWidth - margin * 2;
  let y = 12;

  const addPageIfNeeded = (height: number) => {
    if (y + height > pageHeight - 12) {
      doc.addPage();
      y = 12;
    }
  };

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(13);
  const leftWidth = contentWidth * 0.56;
  const firmLines = input.firmName ? doc.splitTextToSize(`Firm: ${input.firmName}`, leftWidth) : [];
  const customerLines = doc.splitTextToSize(`Customer: ${input.customerName || '—'}`, leftWidth);
  const headerLines = firmLines.length + customerLines.length;
  const boxH = 30 + Math.max(headerLines, 2) * 6.4;

  doc.setDrawColor(79, 70, 229);
  doc.setLineWidth(0.7);
  doc.rect(margin, y, contentWidth, boxH);

  const brand = (input.firmName || '').trim();
  if (brand) {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(79, 70, 229);
    let brandSize = 18;
    doc.setFontSize(brandSize);
    const maxBrandW = contentWidth * 0.55;
    while (brandSize > 11 && doc.getTextWidth(brand) > maxBrandW) {
      brandSize -= 1;
      doc.setFontSize(brandSize);
    }
    doc.text(brand, margin + 5, y + 11);
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(71, 85, 105);
  doc.text('ORDER FORM', pageWidth - margin - 5, y + 11, { align: 'right' });

  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text('Sales Order', margin + 5, y + 22);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(13);
  doc.setTextColor(30, 41, 59);
  let headerY = y + 32;
  if (firmLines.length) {
    doc.text(firmLines, margin + 5, headerY);
    headerY += firmLines.length * 6.4;
  }
  doc.text(customerLines, margin + 5, headerY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(`Order no.: ${input.orderNumber || '—'}`, pageWidth - margin - 5, y + 32, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.text(`Date: ${formatDateOnly(input.orderDate || input.createdAt)}`, pageWidth - margin - 5, y + 40, { align: 'right' });

  y += boxH + 8;

  const metaRows: Array<[string, string]> = [
    ['Agent / Aadhat', input.agentName || '—'],
    ['Transport', input.transportName || '—'],
    ['Station', input.station || '—'],
    ['Haste', input.haste || '—'],
    ['Expected date', formatDateOnly(input.expectedDate)],
    ['Price category', input.priceCategory || '—'],
    ['Discount', input.discountRate != null ? `${input.discountRate}%` : '—'],
    ['Shipping', input.shippingCharge != null ? formatMoney(input.shippingCharge) : '—']
  ];

  doc.setFontSize(13);
  const colW = contentWidth / 2 - 4;
  for (let i = 0; i < metaRows.length; i += 2) {
    const left = metaRows[i];
    const right = metaRows[i + 1];
    const leftValue = doc.splitTextToSize(left[1], colW);
    const rightValue = right ? doc.splitTextToSize(right[1], colW) : [];
    const rowH = (1 + Math.max(leftValue.length, rightValue.length || 1)) * 5.8 + 2;
    addPageIfNeeded(rowH);
    const rightX = margin + contentWidth / 2 + 4;
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(71, 85, 105);
    doc.text(left[0], margin, y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(leftValue, margin, y + 5.8);
    if (right) {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(71, 85, 105);
      doc.text(right[0], rightX, y);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(15, 23, 42);
      doc.text(rightValue, rightX, y + 5.8);
    }
    y += rowH;
  }

  if (input.remarks?.trim()) {
    doc.setFontSize(13);
    const wrapped = doc.splitTextToSize(input.remarks.trim(), contentWidth - 32);
    addPageIfNeeded(8 + wrapped.length * 5.8);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(71, 85, 105);
    doc.text('Remarks', margin, y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(wrapped, margin + 32, y);
    y += Math.max(6, wrapped.length * 5.8) + 3;
  }

  y += 2;
  addPageIfNeeded(12);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.4);
  doc.line(margin, y, pageWidth - margin, y);
  y += 8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  doc.text('Designs', margin, y);
  y += 4;

  let grandTotal = 0;
  let totalQty = 0;
  const photoW = 36;
  const photoH = 48;

  if (input.orderLines.length === 0) {
    y += 8;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(13);
    doc.text('No designs on this order.', margin, y);
    y += 8;
  }

  for (const line of input.orderLines) {
    const seen = new Set<string>();
    const title = [line.designCode, line.designName]
      .map(part => String(part || '').trim())
      .filter(part => {
        const key = part.toLowerCase();
        if (!part || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .join('   ·   ') || 'Design';
    const subtitle = [line.catalogueName, line.fabric].filter(Boolean).join('   ·   ');
    const rate = Number(line.basePrice) || 0;
    const amount = rate * line.quantity;
    grandTotal += amount;
    totalQty += line.quantity;

    const textX = margin + photoW + 5;
    const textW = contentWidth - photoW - 5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    const titleLines = doc.splitTextToSize(title, textW);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(12);
    const subLines = subtitle ? doc.splitTextToSize(subtitle, textW) : [];
    const remarkLines = line.remarks?.trim() ? doc.splitTextToSize(line.remarks.trim(), textW) : [];
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    const moneyLines = doc.splitTextToSize(
      `Qty  ${line.quantity}      Rate  ${formatMoney(rate)}      Amount  ${formatMoney(amount)}`,
      textW
    );
    const textH = 4 + titleLines.length * 6.6 + (subLines.length ? subLines.length * 5.6 + 1 : 0) + moneyLines.length * 5.8 + 6 + (remarkLines.length ? remarkLines.length * 5.6 + 4 : 0);
    const rowH = Math.max(photoH, textH) + 5;
    addPageIfNeeded(rowH);

    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.rect(margin, y, photoW, photoH, 'FD');
    tryAddImage(doc, line.image, margin + 0.5, y + 0.5, photoW - 1, photoH - 1);

    let textY = y + 6;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.setTextColor(15, 23, 42);
    doc.text(titleLines, textX, textY);
    textY += titleLines.length * 6.6;

    if (subLines.length) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(12);
      doc.setTextColor(71, 85, 105);
      doc.text(subLines, textX, textY);
      textY += subLines.length * 5.6 + 1;
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(15, 23, 42);
    doc.text(moneyLines, textX, textY + 5);
    textY += moneyLines.length * 5.8 + 2;

    if (remarkLines.length) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(12);
      doc.setTextColor(71, 85, 105);
      doc.text(remarkLines, textX, textY + 3);
    }

    y += rowH;
  }

  addPageIfNeeded(18);
  doc.setDrawColor(203, 213, 225);
  doc.line(margin, y, pageWidth - margin, y);
  y += 9;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  doc.text(`Total quantity: ${totalQty}`, margin, y);
  doc.text(`Grand total:  ${formatMoney(grandTotal)}`, pageWidth - margin, y, { align: 'right' });
  y += 10;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(100, 116, 139);
  doc.text('Computer-generated order form by ThreadX.', margin, y);

  return doc;
}

export async function buildOrderSummaryPdfBlob(input: OrderSummaryPdfInput): Promise<Blob> {
  const ready = await withEmbeddedDesigns(input);
  return buildOrderSummaryPdf(ready).output('blob');
}

export async function downloadOrderSummaryPdf(input: OrderSummaryPdfInput) {
  const ready = await withEmbeddedDesigns(input);
  buildOrderSummaryPdf(ready).save(getPdfFileName(input));
}

export async function downloadOrderSummaryPdfBlob(input: OrderSummaryPdfInput) {
  const blob = await buildOrderSummaryPdfBlob(input);
  await downloadBlob(blob, getPdfFileName(input));
}

const blobToDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('Could not prepare PDF for sharing'));
    reader.readAsDataURL(blob);
  });

export async function shareOrderSummaryPdf(input: OrderSummaryPdfInput) {
  const blob = await buildOrderSummaryPdfBlob(input);
  const fileName = getPdfFileName(input);
  const file = new File([blob], fileName, { type: 'application/pdf' });

  if (isNativeAndroid()) {
    const dataUrl = await blobToDataUrl(blob);
    await shareFileNative(dataUrl, fileName, 'application/pdf');
    return;
  }

  if (typeof navigator !== 'undefined' && navigator.share) {
    try {
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Order form', text: `Order form — ${input.customerName}` });
        return;
      }
    } catch (error: any) {
      if (error?.name === 'AbortError') return;
    }
  }

  await downloadBlob(blob, fileName);
}

function usableImage(image?: string | null) {
  if (!image) return null;
  if (image.startsWith('http') || image.startsWith('data:image') || image.startsWith('blob:')) return image;
  return null;
}

export function orderToPdfInput(order: Order, firmName?: string | null): OrderSummaryPdfInput {
  const lines = (order.orderLines || []).map(line => ({
    designId: line.designId,
    designCode: line.designCode,
    designName: line.designName,
    fabric: line.fabric,
    catalogueName: null,
    image: usableImage(line.imageThumb) || usableImage(line.image),
    quantity: Number(line.quantity) || 0,
    basePrice: line.basePrice || line.retailPrice || 0,
    remarks: line.remarks
  }));

  if (lines.length === 0 && (order.design || order.designId)) {
    lines.push({
      designId: order.designId || order.design?.id || null,
      designCode: null,
      designName: order.design?.name || 'Design',
      fabric: order.design?.fabric,
      catalogueName: null,
      image: usableImage(order.design?.imageThumb) || usableImage(order.design?.image),
      quantity: order.quantity,
      basePrice: order.design?.basePrice || order.design?.retailPrice || 0,
      remarks: order.remarks
    });
  }

  return {
    customerName: order.buyerName,
    orderNumber: order.orderNumber,
    createdAt: order.createdAt,
    orderDate: order.orderDate,
    expectedDate: order.expectedDate,
    firmName: firmName || null,
    agentName: order.agentName,
    transportName: order.transportName,
    haste: order.haste,
    station: order.station,
    priceCategory: order.priceCategory,
    discountRate: order.discountRate,
    shippingCharge: order.shippingCharge,
    remarks: order.remarks,
    orderLines: lines
  };
}
