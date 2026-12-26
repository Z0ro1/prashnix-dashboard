'use client';

import React from 'react';
import Link from 'next/link';

export function AuthCardShell({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <Link href="/" className="flex items-center justify-center gap-2.5 group">
          <div className="w-9 h-9 rounded-lg bg-slate-900 text-white flex items-center justify-center text-sm font-semibold tracking-tight group-hover:bg-slate-800 transition-colors">
            P
          </div>
          <div className="text-left">
            <span className="block text-sm font-semibold text-slate-900 leading-tight">
              Prashnix
            </span>
            <span className="block text-[11px] text-slate-500 leading-tight">
              Administration
            </span>
          </div>
        </Link>

        <h1 className="mt-6 text-center text-xl font-semibold text-slate-900 tracking-tight">
          {title}
        </h1>
        <p className="mt-1.5 text-center text-xs text-slate-500 leading-relaxed">
          {subtitle}
        </p>
      </div>

      <div className="mt-7 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="bg-white py-7 px-6 border border-slate-200 rounded-xl shadow-xs sm:px-8">
          {children}
        </div>
        {footer && <div className="mt-5 text-center text-xs text-slate-500">{footer}</div>}
      </div>
    </div>
  );
}
