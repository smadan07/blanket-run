import { useEffect, useRef, useState } from 'react';
import { requestPhotoUpload, uploadProofToS3 } from '../api.js';
import { compressImageToJpeg } from '../utils/image.js';
import { buildPickupShareUrl } from '../utils/whatsapp.js';

const STEPS = ['CLAIMED', 'COLLECTED', 'DELIVERED'];

function formatTimeLeft(expiresAt, nowMs) {
  if (!expiresAt) return '';
  const diffMs = Date.parse(expiresAt) - nowMs;
  if (Number.isNaN(diffMs)) return '';
  if (diffMs <= 0) return 'Hold expired — releasing stock soon';
  const totalMinutes = Math.ceil(diffMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0) {
    return `${hours}h ${mins}m left to collect`;
  }
  return `${mins}m left to collect`;
}

export function PickupCard({
  claim,
  savedCode,
  savedVolunteerName,
  onCollect,
  onDeliver,
  onCancel,
  busyId
}) {
  const [manualCode, setManualCode] = useState('');
  const [copied, setCopied] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [photoStatus, setPhotoStatus] = useState('idle'); // 'idle' | 'uploading' | 'uploaded' | 'error'
  const [photoError, setPhotoError] = useState('');
  const fileInputRef = useRef(null);

  const activeCode = savedCode || manualCode.trim().toUpperCase();
  const isBusy = busyId === claim.claimId;
  const canAct = claim.status === 'CLAIMED' || claim.status === 'COLLECTED';
  const isMyPickup = Boolean(savedCode);
  const stepIndex = STEPS.indexOf(claim.status);
  const timeLeft = claim.status === 'CLAIMED' ? formatTimeLeft(claim.expiresAt, nowMs) : '';
  const shareUrl = isMyPickup ? buildPickupShareUrl(claim, timeLeft) : '';
  const showProofBadge = Boolean(claim.hasProof) || (claim.status === 'COLLECTED' && photoStatus === 'uploaded');

  useEffect(() => {
    if (claim.status !== 'CLAIMED' || !claim.expiresAt) return undefined;
    const timer = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [claim.status, claim.expiresAt]);

  useEffect(() => {
    if (claim.status !== 'COLLECTED') {
      setPhotoStatus('idle');
      setPhotoError('');
    }
  }, [claim.status]);

  function handleCopy() {
    if (!savedCode || !navigator.clipboard) return;
    navigator.clipboard.writeText(savedCode).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  async function handlePhotoSelected(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeCode) return;

    setPhotoStatus('uploading');
    setPhotoError('');
    try {
      const jpegBlob = await compressImageToJpeg(file);
      const presign = await requestPhotoUpload(claim.claimId, activeCode);
      await uploadProofToS3(presign, jpegBlob);
      setPhotoStatus('uploaded');
    } catch (err) {
      setPhotoStatus('error');
      setPhotoError(err?.message || 'Could not upload photo.');
    }
  }

  return (
    <div className="pickup-card">
      <div className="pickup-header">
        <div className="pickup-badges">
          <span className={`status-pill status-${claim.status}`}>{claim.status}</span>
          {showProofBadge && <span className="proof-badge">✓ Photo proof added</span>}
        </div>
        <span className="area-tag">{claim.areaName}</span>
      </div>

      <div className="pickup-route">
        {claim.pointName} → {claim.shelterName}
      </div>

      <div className="pickup-meta">
        Volunteer:{' '}
        <strong>
          {savedVolunteerName || claim.volunteerInitials || 'Volunteer'}
        </strong>{' '}
        · {claim.blankets} blankets, {claim.jackets} jackets
      </div>

      {timeLeft && <div className="time-left-pill">⏳ {timeLeft}</div>}

      {claim.status !== 'CANCELLED' && claim.status !== 'EXPIRED' && (
        <div className="mini-steps" aria-label="Pickup progress">
          {STEPS.map((step, idx) => (
            <span
              key={step}
              className={`mini-step ${idx <= stepIndex ? 'done' : ''}`}
            >
              {idx < stepIndex ? '✓ ' : ''}
              {step.charAt(0) + step.slice(1).toLowerCase()}
            </span>
          ))}
        </div>
      )}

      {savedCode && canAct && (
        <div className="pickup-meta code-row">
          <span>
            Private code: <span className="code-badge">{savedCode}</span>
          </span>
          <button type="button" className="btn-copy" onClick={handleCopy}>
            {copied ? 'Copied!' : 'Copy'}
          </button>
        </div>
      )}

      {claim.status === 'COLLECTED' && (
        <div className="proof-upload-box">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only-input"
            aria-label="Add delivery photo"
            disabled={isBusy || photoStatus === 'uploading' || !activeCode}
            onChange={handlePhotoSelected}
          />
          <div className="proof-upload-row">
            <button
              type="button"
              className="btn-small"
              disabled={isBusy || photoStatus === 'uploading' || !activeCode}
              onClick={() => fileInputRef.current?.click()}
            >
              {photoStatus === 'uploading'
                ? 'Uploading photo...'
                : photoStatus === 'uploaded'
                  ? 'Replace delivery photo'
                  : 'Add delivery photo'}
            </button>
            <span className="proof-optional-tag">Optional</span>
          </div>
          <div className="field-hint">
            Photograph the blankets only, no faces or personal info.
          </div>
          {photoStatus === 'error' && (
            <div className="proof-warning" role="status">
              {photoError} You can still mark delivered without a photo.
            </div>
          )}
        </div>
      )}

      {(canAct || isMyPickup) && (
        <div className="pickup-actions">
          {canAct && !savedCode && (
            <input
              className="code-input"
              type="text"
              placeholder="Enter claim code"
              maxLength={10}
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
            />
          )}

          {claim.status === 'CLAIMED' && (
            <>
              <button
                type="button"
                className="btn-action btn-collect"
                disabled={isBusy || !activeCode}
                onClick={() => onCollect(claim.claimId, activeCode)}
              >
                {isBusy ? 'Updating...' : 'Mark Collected'}
              </button>
              <button
                type="button"
                className="btn-action btn-cancel"
                disabled={isBusy || !activeCode}
                onClick={() => onCancel(claim.claimId, activeCode)}
              >
                Cancel Claim
              </button>
            </>
          )}

          {claim.status === 'COLLECTED' && (
            <button
              type="button"
              className="btn-action btn-deliver"
              disabled={isBusy || !activeCode}
              onClick={() => onDeliver(claim.claimId, activeCode, photoStatus === 'uploaded')}
            >
              {isBusy ? 'Updating...' : 'Mark Delivered'}
            </button>
          )}

          {isMyPickup && (
            <a
              className="btn-whatsapp"
              href={shareUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Share on WhatsApp
            </a>
          )}
        </div>
      )}
    </div>
  );
}
