import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { requireAdmin } from '@/utils/adminAuth';
import { logSecurityEvent } from '@/utils/auditLogger';

export const dynamic = 'force-dynamic';

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif'
]);

const ALLOWED_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif']);
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Validate image buffer using magic bytes (file signature verification).
 * Defends against MIME type spoofing where a non-image file is given an image MIME header.
 */
function validateMagicBytes(buffer: Buffer): { valid: boolean; detectedType?: string } {
  if (buffer.length < 12) return { valid: false };

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { valid: true, detectedType: 'image/jpeg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { valid: true, detectedType: 'image/png' };
  }

  // GIF: GIF87a or GIF89a (47 49 46 38 37 61 or 47 49 46 38 39 61)
  if (
    buffer[0] === 0x47 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x38 &&
    (buffer[4] === 0x37 || buffer[4] === 0x39) &&
    buffer[5] === 0x61
  ) {
    return { valid: true, detectedType: 'image/gif' };
  }

  // WebP: RIFF (bytes 0-3) + WEBP (bytes 8-11)
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return { valid: true, detectedType: 'image/webp' };
  }

  return { valid: false };
}

/**
 * Scan for polyglot script payloads embedded in binary image headers or comments.
 */
function containsMaliciousPayload(buffer: Buffer): boolean {
  // Check the first 4KB and last 4KB for script tags or executable signatures
  const head = buffer.subarray(0, Math.min(buffer.length, 4096)).toString('latin1').toLowerCase();
  const tail = buffer.subarray(Math.max(0, buffer.length - 4096)).toString('latin1').toLowerCase();
  const sample = head + ' ' + tail;

  const dangerousPatterns = [
    '<script',
    '</script>',
    'javascript:',
    '<?php',
    '<%',
    '<svg',
    'xmlns="http://www.w3.org/2000/svg"',
    'onload=',
    'onerror=',
    'eval(',
    'document.cookie'
  ];

  return dangerousPatterns.some(pattern => sample.includes(pattern));
}

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Missing Supabase env vars');
  return createClient(url, key);
}

export async function POST(request: Request) {
  try {
    const auth = await requireAdmin(request, 'products');
    if (!auth.authorized) return auth.response;

    const formData = await request.formData();
    const file = formData.get('file') as File | null;
    
    if (!file) {
      return NextResponse.json({ success: false, error: 'No file uploaded' }, { status: 400 });
    }

    // Size validation
    if (file.size > MAX_FILE_SIZE_BYTES) {
      return NextResponse.json({ 
        success: false, 
        error: `File size exceeds the limit of ${MAX_FILE_SIZE_BYTES / (1024 * 1024)}MB` 
      }, { status: 400 });
    }

    // Client-reported MIME validation
    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      return NextResponse.json({ 
        success: false, 
        error: 'Invalid file format. Allowed formats: JPG, PNG, WebP, GIF' 
      }, { status: 400 });
    }

    // Extension validation
    const rawExt = (file.name.split('.').pop() || '').toLowerCase().trim();
    if (!ALLOWED_EXTENSIONS.has(rawExt)) {
      return NextResponse.json({ 
        success: false, 
        error: 'Invalid file extension. Allowed extensions: jpg, jpeg, png, webp, gif' 
      }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    // Magic bytes verification (guards against spoofed Content-Type)
    const magicCheck = validateMagicBytes(buffer);
    if (!magicCheck.valid) {
      await logSecurityEvent({
        actorId: auth.user?.id,
        actorName: auth.user?.email,
        action: 'UPLOAD_REJECTED_MAGIC_BYTES',
        entity: 'media_storage',
        details: { fileName: file.name, reportedType: file.type, fileSize: file.size }
      });
      return NextResponse.json({ 
        success: false, 
        error: 'File signature verification failed: file content does not match legitimate image format.' 
      }, { status: 400 });
    }

    // Anti-polyglot check
    if (containsMaliciousPayload(buffer)) {
      await logSecurityEvent({
        actorId: auth.user?.id,
        actorName: auth.user?.email,
        action: 'UPLOAD_BLOCKED_MALICIOUS_PAYLOAD',
        entity: 'media_storage',
        details: { fileName: file.name, reportedType: file.type, fileSize: file.size }
      });
      return NextResponse.json({ 
        success: false, 
        error: 'Security rejection: Potential script payload detected within uploaded file.' 
      }, { status: 400 });
    }

    // Normalized safe extension based on detected magic bytes
    let safeExt = rawExt;
    if (magicCheck.detectedType === 'image/jpeg' && safeExt !== 'jpg' && safeExt !== 'jpeg') safeExt = 'jpg';
    if (magicCheck.detectedType === 'image/png' && safeExt !== 'png') safeExt = 'png';
    if (magicCheck.detectedType === 'image/webp' && safeExt !== 'webp') safeExt = 'webp';
    if (magicCheck.detectedType === 'image/gif' && safeExt !== 'gif') safeExt = 'gif';

    const fileName = `${Date.now()}_${Math.random().toString(36).substring(2, 9)}.${safeExt}`;
    const filePath = `uploads/${fileName}`;

    const supabase = getSupabase();
    const { error } = await supabase.storage
      .from('aadhya-media')
      .upload(filePath, buffer, {
        contentType: magicCheck.detectedType || file.type,
        upsert: false
      });

    if (error) {
      throw error;
    }

    const { data: publicUrlData } = supabase.storage
      .from('aadhya-media')
      .getPublicUrl(filePath);

    return NextResponse.json({ 
      success: true, 
      url: publicUrlData.publicUrl 
    });

  } catch (err: any) {
    console.error('Upload error:', err);
    return NextResponse.json({ success: false, error: err.message || 'Upload failed' }, { status: 500 });
  }
}
