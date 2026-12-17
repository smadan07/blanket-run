import { useState } from 'react';

const STEPS = ['CLAIMED', 'COLLECTED', 'DELIVERED'];

export function PickupCard({ claim, savedCode, onCollect, onDeliver, onCancel, busyId }) {
  const [manualCode, setManualCode] = useState('');
  const [copied, setCopied] = useState(false);
  const activeCode = savedCode || manualCode.trim().toUpperCase();
  const isBusy = busyId === claim.claimId;
  const canAct = claim.status === 'CLAIMED' || claim.status === 'COLLECTED';
  const stepIndex = STEPS.indexOf(claim.status);

  function handleCopy() {
    if (!savedCode || !navigator.clipboard) return;
    navigator.clipboard.writeText(savedCode).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  return (
    <div className="pickup-card">
      <div className="pickup-header">
        <span className={`status-pill status-${claim.status}`}>{claim.status}</span>
        <span className="area-tag">{claim.areaName}</span>
      </div>

      <div className="pickup-route">
        {claim.pointName} → {claim.shelterName}
      </div>

      <div className="pickup-meta">
        Volunteer: <strong>{claim.volunteerName}</strong> · {claim.blankets} blankets, {claim.jackets} jackets
      </div>

      {claim.status !== 'CANCELLED' && (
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

      {canAct && (
        <div className="pickup-actions">
          {!savedCode && (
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
              onClick={() => onDeliver(claim.claimId, activeCode)}
            >
              {isBusy ? 'Updating...' : 'Mark Delivered'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
