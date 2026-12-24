import React, { useState, useMemo, useRef } from 'react';
import { buildPersonProfile } from '../utils/personAggregator';
import { formatINR } from '../utils/propertyParser';
import { transliterate } from '../utils/searchLogic';
import { useModalFocus } from '../utils/useModalFocus';
import DeedDetailModal from './DeedDetailModal';
import PropertyTimelineModal from './PropertyTimelineModal';
import OriginalFileViewerModal from './OriginalFileViewerModal';

const PersonProfileModal = ({ personName, dataset, onClose, onExportExcel, onExportCSV }) => {
  const modalRef = useRef(null);
  const closeButtonRef = useRef(null);

  const [selectedFileFilter, setSelectedFileFilter] = useState('ALL');
  const [innerFilter, setInnerFilter] = useState('');
  const [inspectedRecord, setInspectedRecord] = useState(null);
  const [inspectedOriginalRecord, setInspectedOriginalRecord] = useState(null);
  const [inspectedTimeline, setInspectedTimeline] = useState(null);

  useModalFocus({
    modalRef,
    onClose,
    initialFocusRef: closeButtonRef,
    paused: Boolean(inspectedRecord || inspectedTimeline || inspectedOriginalRecord)
  });

  const profile = useMemo(() => {
    return buildPersonProfile(dataset, personName);
  }, [dataset, personName]);

  const filteredRecords = useMemo(() => {
    if (!profile) return [];
    let list = profile.records;
    if (selectedFileFilter !== 'ALL') {
      list = list.filter(rec => rec.sourceFile === selectedFileFilter);
    }
    if (innerFilter.trim()) {
      const q = innerFilter.toLowerCase().trim();
      list = list.filter(rec =>
        rec.sourceFile.toLowerCase().includes(q) ||
        rec.roles.some(r => r.toLowerCase().includes(q)) ||
        rec.attributes.some(a => String(a.value).toLowerCase().includes(q) || a.key.toLowerCase().includes(q))
      );
    }
    return list;
  }, [profile, selectedFileFilter, innerFilter]);

  if (!personName || !profile) return null;

  const hasContacts =
    profile.contacts.phones.length > 0 ||
    profile.contacts.emails.length > 0 ||
    profile.contacts.addresses.length > 0 ||
    profile.contacts.ids.length > 0;

  const safePersonFilename = `Person_${transliterate(personName).replace(/[^a-z0-9_-]+/gi, '_').slice(0, 40)}`;

  return (
    <div
      className="modal-backdrop"
      onClick={onClose}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'rgba(0, 0, 0, 0.65)',
        backdropFilter: 'blur(3px)',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        zIndex: 9998,
        padding: '1rem'
      }}
    >
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Complete profile for ${profile.displayName}`}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        style={{
          outline: 'none',
          background: 'var(--bg-card)',
          color: 'var(--text-main)',
          borderRadius: '14px',
          width: '100%',
          maxWidth: '940px',
          maxHeight: '90vh',
          overflowY: 'auto',
          boxShadow: '0 24px 48px rgba(0, 0, 0, 0.28)',
          border: '1px solid var(--border-color)',
          padding: '1.5rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '1.25rem'
        }}
      >
        {/* Header Bar */}
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: '1rem',
          borderBottom: '1px solid var(--border-color)',
          paddingBottom: '1rem'
        }}>
          <div style={{ flex: '1 1 280px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap', marginBottom: '0.35rem' }}>
              <span style={{
                background: '#3b82f6',
                color: '#fff',
                padding: '0.2rem 0.6rem',
                borderRadius: '6px',
                fontSize: '0.75rem',
                fontWeight: 700
              }}>
                👤 Unified Person Profile
              </span>
              <span style={{
                background: 'rgba(16, 185, 129, 0.12)',
                color: '#059669',
                border: '1px solid rgba(16, 185, 129, 0.3)',
                padding: '0.2rem 0.6rem',
                borderRadius: '6px',
                fontSize: '0.75rem',
                fontWeight: 700
              }}>
                {profile.totalRecords} Record{profile.totalRecords === 1 ? '' : 's'} across {profile.totalFiles} File{profile.totalFiles === 1 ? '' : 's'}
              </span>
            </div>

            <h2 style={{ margin: '0.2rem 0', fontSize: '1.45rem', fontWeight: 800, color: 'var(--text-main)' }}>
              {profile.displayName}
            </h2>

            {profile.nameVariants.length > 1 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.35rem', marginTop: '0.4rem' }}>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                  Matched Variants:
                </span>
                {profile.nameVariants.map((variant, idx) => (
                  <span key={idx} style={{
                    fontSize: '0.72rem',
                    padding: '0.15rem 0.45rem',
                    borderRadius: '4px',
                    background: 'var(--bg-main)',
                    border: '1px solid var(--border-color)',
                    color: 'var(--text-main)'
                  }}>
                    {variant}
                  </span>
                ))}
              </div>
            )}

            {profile.hasMiddleNameAmbiguity && (
              <div
                data-testid="middle-name-ambiguity-warning"
                style={{
                  marginTop: '0.55rem',
                  padding: '0.45rem 0.7rem',
                  borderRadius: '6px',
                  background: 'rgba(245, 158, 11, 0.12)',
                  border: '1px solid rgba(245, 158, 11, 0.45)',
                  color: '#92400e',
                  fontSize: '0.76rem',
                  fontWeight: 600
                }}
              >
                ⚠️ Possible namesake overlap: Records include distinct middle names ({profile.conflictingMiddleVariants.join(', ')}). Include the middle name to isolate one individual.
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center', flexWrap: 'wrap' }}>
            {onExportExcel && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onExportExcel(filteredRecords.map(r => r.row), safePersonFilename)}
                style={{ fontSize: '0.78rem', padding: '0.4rem 0.75rem' }}
                title="Download all records for this person as Excel"
              >
                📥 Excel
              </button>
            )}
            {onExportCSV && (
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => onExportCSV(filteredRecords.map(r => r.row), safePersonFilename)}
                style={{ fontSize: '0.78rem', padding: '0.4rem 0.75rem' }}
                title="Download all records for this person as CSV"
              >
                📄 CSV
              </button>
            )}
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => window.print()}
              style={{ fontSize: '0.78rem', padding: '0.4rem 0.75rem' }}
              title="Print or save PDF"
            >
              🖨️ Print
            </button>
            <button
              ref={closeButtonRef}
              type="button"
              onClick={onClose}
              aria-label="Close Person Profile Modal"
              title="Close Modal (Esc)"
              style={{
                background: 'var(--bg-main)',
                border: '1px solid var(--border-color)',
                borderRadius: '6px',
                padding: '0.4rem 0.7rem',
                fontSize: '0.95rem',
                fontWeight: 700,
                cursor: 'pointer',
                color: 'var(--text-muted)'
              }}
            >
              ✕
            </button>
          </div>
        </div>

        {/* Consolidated Summary Grid (Contacts, Roles, Financials, Facts) */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))',
          gap: '0.85rem'
        }}>
          {/* Roles & Source Files Card */}
          <div style={{
            background: 'var(--bg-main)',
            border: '1px solid var(--border-color)',
            borderRadius: '10px',
            padding: '0.9rem'
          }}>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '0.5rem' }}>
              🏷️ Roles & Uploaded Files
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginBottom: '0.6rem' }}>
              {profile.roles.map((r, i) => (
                <span key={i} style={{
                  fontSize: '0.75rem',
                  fontWeight: 700,
                  padding: '0.2rem 0.5rem',
                  borderRadius: '9999px',
                  background: r.role.includes('Purchaser') ? 'rgba(16, 185, 129, 0.14)' : r.role.includes('Seller') ? 'rgba(239, 68, 68, 0.14)' : 'rgba(59, 130, 246, 0.14)',
                  color: r.role.includes('Purchaser') ? '#059669' : r.role.includes('Seller') ? '#dc2626' : '#2563eb'
                }}>
                  {r.role} ({r.count})
                </span>
              ))}
            </div>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
              {profile.files.map((f, i) => (
                <div key={i}>
                  📁 <strong style={{ color: 'var(--text-main)' }}>{f.fileName}</strong> — {f.count} match{f.count === 1 ? '' : 'es'}
                </div>
              ))}
            </div>
          </div>

          {/* Contact & IDs Card (when available across any file) */}
          {hasContacts && (
            <div style={{
              background: 'var(--bg-main)',
              border: '1px solid var(--border-color)',
              borderRadius: '10px',
              padding: '0.9rem'
            }}>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '0.5rem' }}>
                📇 Contact & Identity Details
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', fontSize: '0.82rem' }}>
                {profile.contacts.phones.map((p, idx) => (
                  <div key={`ph-${idx}`}>
                    📞 <strong>{p.value}</strong> <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>({p.sourceFile})</span>
                  </div>
                ))}
                {profile.contacts.emails.map((e, idx) => (
                  <div key={`em-${idx}`}>
                    ✉️ <strong>{e.value}</strong> <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>({e.sourceFile})</span>
                  </div>
                ))}
                {profile.contacts.addresses.map((a, idx) => (
                  <div key={`ad-${idx}`}>
                    📍 <span>{a.value}</span> <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>({a.sourceFile})</span>
                  </div>
                ))}
                {profile.contacts.ids.map((idItem, idx) => (
                  <div key={`id-${idx}`}>
                    🪪 <span style={{ textTransform: 'uppercase', fontSize: '0.72rem', color: 'var(--text-muted)' }}>{idItem.label}:</span>{' '}
                    <strong>{idItem.value}</strong> <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>({idItem.sourceFile})</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Financials Card (Property and/or Generic Spreadsheet Amounts) */}
          {(profile.financials.hasPropertyFinancials || profile.financials.genericTotals.length > 0) && (
            <div style={{
              background: 'var(--bg-main)',
              border: '1px solid var(--border-color)',
              borderRadius: '10px',
              padding: '0.9rem'
            }}>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '0.5rem' }}>
                💰 Consolidated Financial Summary
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', fontSize: '0.84rem' }}>
                {profile.financials.totalPurchaseValue > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>As Purchaser / Buyer:</span>
                    <strong style={{ color: '#059669' }}>{profile.financials.formattedTotalPurchase}</strong>
                  </div>
                )}
                {profile.financials.totalSaleValue > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>As Seller:</span>
                    <strong style={{ color: '#dc2626' }}>{profile.financials.formattedTotalSale}</strong>
                  </div>
                )}
                {profile.financials.totalTransactionValue > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Total Deed Consideration:</span>
                    <strong style={{ color: 'var(--text-main)' }}>{profile.financials.formattedTotalTransaction}</strong>
                  </div>
                )}
                {profile.financials.totalStampDuty > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Total Stamp Duty:</span>
                    <strong style={{ color: '#d97706' }}>{profile.financials.formattedTotalStampDuty}</strong>
                  </div>
                )}
                {profile.financials.genericTotals.map((gt, idx) => (
                  <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
                    <span style={{ color: 'var(--text-muted)', textTransform: 'capitalize' }}>
                      {gt.label} ({gt.count}):
                    </span>
                    <strong style={{ color: '#2563eb' }}>₹ {gt.total.toLocaleString('en-IN')}</strong>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Consolidated Key Facts & Properties Summary */}
        {(profile.properties.length > 0 || profile.otherFacts.length > 0) && (
          <div style={{
            background: 'var(--bg-main)',
            border: '1px solid var(--border-color)',
            borderRadius: '10px',
            padding: '0.9rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.75rem'
          }}>
            {profile.properties.length > 0 && (
              <div>
                <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '0.45rem' }}>
                  🏢 Associated Properties / Units ({profile.properties.length})
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
                  {profile.properties.map((prop, idx) => (
                    <div key={idx} style={{
                      background: 'var(--bg-card)',
                      border: '1px solid var(--border-color)',
                      borderRadius: '6px',
                      padding: '0.4rem 0.65rem',
                      fontSize: '0.78rem'
                    }}>
                      <strong>{prop.society}</strong>
                      {prop.flat_no ? ` • Flat ${prop.flat_no}` : ''}
                      {prop.docno ? ` (Doc #${prop.docno})` : ''}
                      {prop.consideration_amt > 0 ? ` • ${formatINR(prop.consideration_amt)}` : ''}
                      <span style={{ color: 'var(--text-muted)', fontSize: '0.7rem', marginLeft: '0.35rem' }}>
                        [{prop.sourceFile}]
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {profile.otherFacts.length > 0 && (
              <div>
                <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: '0.45rem' }}>
                  📋 Additional Attributes Found Across Files
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
                  {profile.otherFacts.map((fact, idx) => (
                    <div key={idx} style={{
                      background: 'var(--bg-card)',
                      border: '1px solid var(--border-color)',
                      borderRadius: '6px',
                      padding: '0.3rem 0.55rem',
                      fontSize: '0.76rem'
                    }} title={`From file: ${fact.sourceFile}`}>
                      <span style={{ color: 'var(--text-muted)', textTransform: 'capitalize' }}>{fact.label}: </span>
                      <strong>{fact.value}</strong>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* File Filter Bar & Inner Search */}
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.6rem',
          paddingTop: '0.25rem'
        }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', alignItems: 'center' }}>
            <button
              type="button"
              onClick={() => setSelectedFileFilter('ALL')}
              style={{
                padding: '0.3rem 0.65rem',
                borderRadius: '9999px',
                border: selectedFileFilter === 'ALL' ? '1px solid #3b82f6' : '1px solid var(--border-color)',
                background: selectedFileFilter === 'ALL' ? '#3b82f6' : 'var(--bg-main)',
                color: selectedFileFilter === 'ALL' ? '#fff' : 'var(--text-main)',
                fontSize: '0.75rem',
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              All Files ({profile.totalRecords})
            </button>
            {profile.files.map((f) => (
              <button
                key={f.fileName}
                type="button"
                onClick={() => setSelectedFileFilter(f.fileName)}
                style={{
                  padding: '0.3rem 0.65rem',
                  borderRadius: '9999px',
                  border: selectedFileFilter === f.fileName ? '1px solid #3b82f6' : '1px solid var(--border-color)',
                  background: selectedFileFilter === f.fileName ? '#3b82f6' : 'var(--bg-main)',
                  color: selectedFileFilter === f.fileName ? '#fff' : 'var(--text-main)',
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                📁 {f.fileName} ({f.count})
              </button>
            ))}
          </div>

          {profile.totalRecords > 3 && (
            <input
              type="text"
              placeholder="Filter within records..."
              value={innerFilter}
              onChange={(e) => setInnerFilter(e.target.value)}
              style={{
                padding: '0.35rem 0.65rem',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
                background: 'var(--bg-main)',
                color: 'var(--text-main)',
                fontSize: '0.8rem',
                minWidth: '200px'
              }}
            />
          )}
        </div>

        {/* All Matched Records List */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          {filteredRecords.map((rec, idx) => (
            <div
              key={idx}
              style={{
                background: 'var(--bg-main)',
                border: '1px solid var(--border-color)',
                borderRadius: '10px',
                padding: '1rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.7rem'
              }}
            >
              {/* Record Header */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                  <span style={{
                    background: '#3b82f6',
                    color: '#fff',
                    padding: '0.15rem 0.45rem',
                    borderRadius: '4px',
                    fontSize: '0.72rem',
                    fontWeight: 700
                  }}>
                    #{idx + 1}
                  </span>
                  <span style={{
                    background: 'rgba(59, 130, 246, 0.12)',
                    color: '#2563eb',
                    border: '1px solid rgba(59, 130, 246, 0.3)',
                    padding: '0.15rem 0.5rem',
                    borderRadius: '4px',
                    fontSize: '0.75rem',
                    fontWeight: 700
                  }}>
                    📁 {rec.sourceFile} {rec.sourceSheet ? `• ${rec.sourceSheet}` : ''}
                  </span>
                  {rec.roles.map((r, rIdx) => (
                    <span key={rIdx} style={{
                      background: r.includes('Purchaser') ? 'rgba(16, 185, 129, 0.14)' : r.includes('Seller') ? 'rgba(239, 68, 68, 0.14)' : 'rgba(139, 92, 246, 0.14)',
                      color: r.includes('Purchaser') ? '#059669' : r.includes('Seller') ? '#dc2626' : '#7c3aed',
                      padding: '0.15rem 0.5rem',
                      borderRadius: '4px',
                      fontSize: '0.72rem',
                      fontWeight: 700
                    }}>
                      {r}
                    </span>
                  ))}
                  {rec.dateStr && rec.dateStr !== '—' && (
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                      📅 {rec.dateStr}
                    </span>
                  )}
                </div>

                <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => setInspectedRecord(rec.row)}
                    style={{ fontSize: '0.74rem', padding: '0.25rem 0.55rem' }}
                  >
                    📄 Software Details
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => setInspectedOriginalRecord({
                      ...rec.row,
                      _matchedColumns: rec.matchedColumns || rec.row?._matchedColumns
                    })}
                    style={{ fontSize: '0.74rem', padding: '0.25rem 0.55rem', borderColor: '#10b981', color: '#059669' }}
                  >
                    📂 Open Original File
                  </button>
                  {(rec.row.flat_no || rec.row.society) && (
                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={() => setInspectedTimeline(rec.row)}
                      style={{ fontSize: '0.74rem', padding: '0.25rem 0.55rem', borderColor: '#3b82f6', color: '#2563eb' }}
                    >
                      📜 Unit Timeline
                    </button>
                  )}
                </div>
              </div>

              {/* All Non-Empty Attributes in This File Row */}
              <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(195px, 1fr))',
                gap: '0.55rem'
              }}>
                {rec.attributes.map((attr, aIdx) => (
                  <div
                    key={aIdx}
                    style={{
                      background: 'var(--bg-card)',
                      border: '1px solid var(--border-color)',
                      borderRadius: '6px',
                      padding: '0.45rem 0.6rem'
                    }}
                  >
                    <div style={{
                      fontSize: '0.67rem',
                      color: 'var(--text-muted)',
                      textTransform: 'uppercase',
                      fontWeight: 700,
                      marginBottom: '0.15rem'
                    }}>
                      {attr.key.replace(/_/g, ' ')}
                    </div>
                    <div style={{
                      fontSize: '0.82rem',
                      fontWeight: 600,
                      color: 'var(--text-main)',
                      wordBreak: 'break-word'
                    }}>
                      {['consideration_amt', 'marketvalue', 'stampdutypaid', 'registrationfees'].includes(attr.key.toLowerCase())
                        ? formatINR(attr.value)
                        : String(attr.value)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Nested Detail Modals */}
      {inspectedRecord && (
        <DeedDetailModal
          deed={inspectedRecord}
          onClose={() => setInspectedRecord(null)}
          onOpenOriginal={(row) => setInspectedOriginalRecord(row)}
        />
      )}
      {inspectedOriginalRecord && (
        <OriginalFileViewerModal
          record={inspectedOriginalRecord}
          dataset={dataset}
          highlightTokens={personName ? [personName, ...String(personName).split(/\s+/).filter(Boolean)] : []}
          onClose={() => setInspectedOriginalRecord(null)}
        />
      )}
      {inspectedTimeline && (
        <PropertyTimelineModal
          deed={inspectedTimeline}
          dataset={dataset}
          onClose={() => setInspectedTimeline(null)}
        />
      )}
    </div>
  );
};

export default PersonProfileModal;
