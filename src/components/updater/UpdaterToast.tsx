// src/components/updater/UpdaterToast.tsx
//
// Non-blocking informational popup that appears in the bottom-right corner
// whenever an app update is available/downloading/ready.
//
// Design:
//  - Glassmorphism card with dark background (matches POS dark theme)
//  - Appears with a slide-up + fade-in animation
//  - Phases:
//      downloading: spinner + progress bar, no close button (keep user informed)
//      ready:       checkmark + "Restart Sekarang" button + "Nanti" dismiss
//      error:       warning icon + auto-dismisses after 8s
// 

import React from 'react';
import { useAutoUpdater } from '../../hooks/useAutoUpdater';

/** Format bytes/s to human-readable speed string. */
function formatSpeed(bps: number): string {
    if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(1)} MB/s`;
    if (bps >= 1_000) return `${(bps / 1_000).toFixed(0)} KB/s`;
    return `${bps.toFixed(0)} B/s`;
}

/** Format bytes to human-readable size. */
function formatBytes(bytes: number): string {
    if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
    if (bytes >= 1_000) return `${(bytes / 1_000).toFixed(0)} KB`;
    return `${bytes} B`;
}

export function UpdaterToast() {
    const { status, version, progress, errorMessage, installNow, dismiss } = useAutoUpdater();

    if (!status) return null;

    return (
        <>
            <style>{`
                @keyframes updater-slide-in-up {
                    from { 
                        opacity: 0; 
                        transform: translateY(30px) scale(0.96); 
                        filter: blur(4px);
                    }
                    to { 
                        opacity: 1; 
                        transform: translateY(0) scale(1); 
                        filter: blur(0);
                    }
                }
                .updater-toast {
                    animation: updater-slide-in-up 0.5s cubic-bezier(0.16, 1, 0.3, 1) both;
                }
                @keyframes updater-shimmer {
                    0% { background-position: 200% 0; }
                    100% { background-position: -200% 0; }
                }
                @keyframes updater-arrow-down {
                    0% { transform: translateY(-1.5px); opacity: 0.35; }
                    50% { transform: translateY(1.5px); opacity: 1; }
                    100% { transform: translateY(-1.5px); opacity: 0.35; }
                }
                .updater-arrow-anim {
                    animation: updater-arrow-down 1.6s infinite ease-in-out;
                }
                @keyframes updater-pop {
                    0% { transform: scale(0.7); opacity: 0; }
                    100% { transform: scale(1); opacity: 1; }
                }
                .updater-pop-icon {
                    animation: updater-pop 0.45s cubic-bezier(0.34, 1.56, 0.64, 1) both;
                }
                @keyframes updater-pulse-dot {
                    0%, 100% { transform: scale(1); opacity: 1; }
                    50% { transform: scale(0.8); opacity: 0.4; }
                }
                .updater-pulse-dot {
                    animation: updater-pulse-dot 1.8s ease-in-out infinite;
                }
            `}</style>

            <div
                className="updater-toast"
                style={{
                    position: 'fixed',
                    bottom: '24px',
                    right: '24px',
                    zIndex: 9999,
                    width: '380px',
                    boxSizing: 'border-box',
                    background: 'linear-gradient(135deg, rgba(28, 36, 43, 0.95) 0%, rgba(17, 22, 27, 0.98) 100%)',
                    backdropFilter: 'blur(20px)',
                    WebkitBackdropFilter: 'blur(20px)',
                    border: '1px solid rgba(255, 83, 0, 0.25)',
                    borderRadius: '16px',
                    boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.2), 0 20px 25px -5px rgba(0, 0, 0, 0.5), 0 10px 10px -5px rgba(0, 0, 0, 0.4), inset 0 1px 0 0 rgba(255, 255, 255, 0.12), 0 0 15px rgba(255, 83, 0, 0.15)',
                    padding: '20px',
                    fontFamily: "'TT Commons', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
                    color: '#E2E8F0',
                }}
            >
                {/* Header row */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '16px', marginBottom: '16px' }}>
                    {/* Icon */}
                    {status === 'downloading' || status === 'available' ? (
                        <span style={{ flexShrink: 0, width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <svg width="40" height="40" viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg">
                                <defs>
                                    <linearGradient id="progress-gradient" x1="0" y1="0" x2="1" y2="1">
                                        <stop offset="0%" stopColor="#FF5300" />
                                        <stop offset="100%" stopColor="#FF8533" />
                                    </linearGradient>
                                </defs>
                                {/* Outer circle track */}
                                <circle cx="20" cy="20" r="17" stroke="rgba(255, 255, 255, 0.08)" strokeWidth="3" />
                                {/* Progress circle */}
                                <circle 
                                    cx="20" 
                                    cy="20" 
                                    r="17" 
                                    stroke="url(#progress-gradient)" 
                                    strokeWidth="3" 
                                    strokeLinecap="round"
                                    strokeDasharray="106.8" 
                                    strokeDashoffset={106.8 - (106.8 * (progress?.percent ?? 0)) / 100}
                                    transform="rotate(-90 20 20)" 
                                    style={{ transition: 'stroke-dashoffset 0.3s ease' }} 
                                />
                                {/* Cloud Icon path */}
                                <path d="M14 21.5C12.5 21.5 11 20.3 11 18.5C11 16.8 12.3 15.5 14 15.5C14.3 13.3 16.3 11.5 18.5 11.5C20.5 11.5 22.2 12.8 22.8 14.7C23.4 14.3 24.1 14 25 14C26.9 14 28.5 15.6 28.5 17.5C28.5 19.4 26.9 21.5 25 21.5" stroke="#FFA07A" strokeWidth="1.5" strokeLinecap="round" />
                                {/* Animated Arrow */}
                                <g className="updater-arrow-anim">
                                    <path d="M20 13.5V20.5" stroke="#FF5300" strokeWidth="2" strokeLinecap="round" />
                                    <path d="M17 17.5L20 20.5L23 17.5" stroke="#FF5300" strokeWidth="2" strokeLinecap="round" />
                                </g>
                            </svg>
                        </span>
                    ) : status === 'ready' ? (
                        <span style={{ flexShrink: 0, width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <svg className="updater-pop-icon" width="40" height="40" viewBox="0 0 40 40" fill="none">
                                <defs>
                                    <linearGradient id="ready-bg-grad" x1="0" y1="0" x2="1" y2="1">
                                        <stop offset="0%" stopColor="rgba(16, 185, 129, 0.15)" />
                                        <stop offset="100%" stopColor="rgba(5, 150, 105, 0.35)" />
                                    </linearGradient>
                                </defs>
                                <circle cx="20" cy="20" r="17" fill="url(#ready-bg-grad)" />
                                <circle cx="20" cy="20" r="17" stroke="#10B981" strokeWidth="1.5" strokeOpacity="0.4" />
                                <path d="M14 20L18 24L26 15" stroke="#34D399" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                        </span>
                    ) : (
                        <span style={{ flexShrink: 0, width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <svg className="updater-pop-icon" width="40" height="40" viewBox="0 0 40 40" fill="none">
                                <defs>
                                    <linearGradient id="error-bg-grad" x1="0" y1="0" x2="1" y2="1">
                                        <stop offset="0%" stopColor="rgba(245, 158, 11, 0.15)" />
                                        <stop offset="100%" stopColor="rgba(180, 83, 9, 0.35)" />
                                    </linearGradient>
                                </defs>
                                <circle cx="20" cy="20" r="17" fill="url(#error-bg-grad)" />
                                <circle cx="20" cy="20" r="17" stroke="#F59E0B" strokeWidth="1.5" strokeOpacity="0.4" />
                                <path d="M20 13V21" stroke="#F59E0B" strokeWidth="2.5" strokeLinecap="round" />
                                <circle cx="20" cy="26" r="1.5" fill="#F59E0B" />
                            </svg>
                        </span>
                    )}

                    {/* Title + version */}
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ 
                            fontSize: '11px', 
                            fontWeight: 750, 
                            color: status === 'ready' ? '#34D399' : status === 'error' ? '#F59E0B' : '#FF5300', 
                            textTransform: 'uppercase',
                            letterSpacing: '0.1em',
                            marginBottom: '4px'
                        }}>
                            {status === 'downloading' || status === 'available'
                                ? 'Mengunduh Update'
                                : status === 'ready'
                                    ? 'Update Siap Pasang'
                                    : 'Gagal Perbarui'}
                        </div>
                        <div style={{
                            fontSize: '15px',
                            fontWeight: 600,
                            color: '#FFFFFF',
                            lineHeight: 1.25,
                        }}>
                            {status === 'downloading' || status === 'available'
                                ? `Versi Baru ${version || ''}`
                                : status === 'ready'
                                    ? `Versi ${version || ''} selesai diunduh`
                                    : 'Terjadi Kesalahan'}
                        </div>
                    </div>
                </div>

                {/* Downloading: progress bar */}
                {(status === 'downloading' || status === 'available') && (
                    <div>
                        <div style={{
                            background: 'rgba(255, 83, 0, 0.08)',
                            borderRadius: '999px', height: '6px',
                            overflow: 'hidden', marginBottom: '10px',
                            border: '1px solid rgba(255, 83, 0, 0.15)',
                            position: 'relative'
                        }}>
                            <div
                                className="updater-progress-bar"
                                style={{
                                    height: '100%', borderRadius: '999px',
                                    background: 'linear-gradient(90deg, #FF5300 0%, #FF8A3D 50%, #FF5300 100%)',
                                    backgroundSize: '200% 100%',
                                    width: `${progress?.percent ?? 0}%`,
                                    boxShadow: '0 0 10px rgba(255, 83, 0, 0.5)',
                                    animation: 'updater-shimmer 2s linear infinite',
                                    transition: 'width 0.3s ease'
                                }}
                            />
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: '#94A3B8', fontWeight: 500, fontFamily: 'monospace' }}>
                            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <span className="updater-pulse-dot" style={{ display: 'inline-block', width: 6, height: 6, borderRadius: '50%', background: '#FF5300', boxShadow: '0 0 8px #FF5300' }} />
                                {progress ? `${progress.percent}%` : 'Memulai…'}
                            </span>
                            {progress && (
                                <span>
                                    {formatBytes(progress.transferred)} / {formatBytes(progress.total)} · {formatSpeed(progress.bytesPerSecond)}
                                </span>
                            )}
                        </div>
                        <div style={{ marginTop: '14px', fontSize: '12px', color: '#94A3B8', lineHeight: 1.45 }}>
                            Pembaruan diunduh di latar belakang. Anda dapat tetap menggunakan aplikasi.
                        </div>
                    </div>
                )}

                {/* Ready: restart prompt */}
                {status === 'ready' && (
                    <div>
                        <p style={{ fontSize: '13px', color: '#CBD5E1', margin: '0 0 18px', lineHeight: 1.5, fontWeight: 500 }}>
                            Pembaruan telah selesai diunduh. Restart aplikasi sekarang untuk menerapkan perubahan terbaru.
                        </p>
                        <div style={{ display: 'flex', gap: '10px' }}>
                            <button
                                id="updater-restart-now-btn"
                                onClick={installNow}
                                style={{
                                    flex: 1, padding: '11px 0', borderRadius: '10px', border: 'none', cursor: 'pointer',
                                    background: 'linear-gradient(135deg, #FF5300 0%, #E04900 100%)',
                                    color: '#FFFFFF', fontSize: '13px', fontWeight: 650,
                                    boxShadow: '0 4px 12px rgba(255, 83, 0, 0.3)',
                                    transition: 'transform 0.2s, filter 0.2s',
                                    fontFamily: "'TT Commons', -apple-system, sans-serif",
                                }}
                                onMouseEnter={e => { (e.target as HTMLButtonElement).style.filter = 'brightness(1.1)'; (e.target as HTMLButtonElement).style.transform = 'translateY(-1px)'; }}
                                onMouseLeave={e => { (e.target as HTMLButtonElement).style.filter = 'none'; (e.target as HTMLButtonElement).style.transform = 'none'; }}
                            >
                                Restart Sekarang
                            </button>
                            <button
                                id="updater-dismiss-btn"
                                onClick={dismiss}
                                style={{
                                    padding: '11px 20px', borderRadius: '10px', 
                                    border: '1px solid rgba(255, 255, 255, 0.1)',
                                    cursor: 'pointer', background: 'rgba(255, 255, 255, 0.05)',
                                    color: '#E2E8F0', fontSize: '13px', fontWeight: 600,
                                    transition: 'background 0.2s, border-color 0.2s, transform 0.2s',
                                    fontFamily: "'TT Commons', -apple-system, sans-serif",
                                }}
                                onMouseEnter={e => { 
                                    (e.target as HTMLButtonElement).style.background = 'rgba(255, 255, 255, 0.1)'; 
                                    (e.target as HTMLButtonElement).style.borderColor = 'rgba(255, 255, 255, 0.2)';
                                    (e.target as HTMLButtonElement).style.transform = 'translateY(-1px)';
                                }}
                                onMouseLeave={e => { 
                                    (e.target as HTMLButtonElement).style.background = 'rgba(255, 255, 255, 0.05)'; 
                                    (e.target as HTMLButtonElement).style.borderColor = 'rgba(255, 255, 255, 0.1)';
                                    (e.target as HTMLButtonElement).style.transform = 'none';
                                }}
                            >
                                Nanti
                            </button>
                        </div>
                    </div>
                )}

                {/* Error: brief message, auto-dismisses */}
                {status === 'error' && (
                    <div style={{ 
                        fontSize: '13px', 
                        color: '#F59E0B', 
                        lineHeight: 1.5, 
                        fontWeight: 500,
                        background: 'rgba(245, 158, 11, 0.08)',
                        border: '1px solid rgba(245, 158, 11, 0.2)',
                        borderRadius: '10px',
                        padding: '12px 14px'
                    }}>
                        {errorMessage || 'Tidak dapat memeriksa pembaruan. Aplikasi akan mencoba lagi saat restart berikutnya.'}
                    </div>
                )}
            </div>
        </>
    );
}
