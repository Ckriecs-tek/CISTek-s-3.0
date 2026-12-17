import React, { useState } from 'react';
import {
  Download,
  Edit3,
  FileText,
  Folder,
  FolderPlus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiRequest, buildUploadUrl, uploadFile } from '../lib/api';
import type { StorageFolder, UserRole } from '../types/erp';

interface FilesModuleProps {
  companyId: string;
  role: UserRole;
  folders: StorageFolder[];
  notify: (title: string, msg: string) => void;
}

export const FilesModule: React.FC<FilesModuleProps> = ({
  companyId,
  role,
  folders,
  notify,
}) => {
  const isAdmin = role === 'admin' || role === 'creador';
  const [activeFolderId, setActiveFolderId] = useState<string | null>(folders[0]?.id || null);

  // Folder form
  const [editFolderId, setEditFolderId] = useState('');
  const [folderName, setFolderName] = useState('');
  const [folderDesc, setFolderDesc] = useState('');

  // File upload
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileDesc, setFileDesc] = useState('');
  const [expiration, setExpiration] = useState('perm');
  const [uploading, setUploading] = useState(false);
  const [search, setSearch] = useState('');

  const activeFolder = folders.find((f) => f.id === activeFolderId) || null;

  const saveFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!folderName.trim()) return;
    try {
      const updated = await apiRequest<StorageFolder[]>('/api/files/folders', {
        method: 'POST',
        body: JSON.stringify({
          id: editFolderId || undefined,
          nombre: folderName,
          descripcion: folderDesc,
        }),
      });
      if (!activeFolderId && updated.length > 0) setActiveFolderId(updated[0].id);
      setEditFolderId('');
      setFolderName('');
      setFolderDesc('');
      notify('Almacén', 'Carpeta guardada.');
    } catch (err) {
      notify('Error', (err as Error).message);
    }
  };

  const deleteFolder = async (id: string) => {
    try {
      await apiRequest(`/api/files/folders/${id}`, { method: 'DELETE' });
      if (activeFolderId === id) setActiveFolderId(null);
    } catch (err) {
      notify('Error', (err as Error).message);
    }
  };

  const uploadToFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || !activeFolder) return;
    setUploading(true);
    try {
      const up = await uploadFile(selectedFile);
      await apiRequest(`/api/files/folders/${activeFolder.id}/link`, {
        method: 'POST',
        body: JSON.stringify({
          filename: up.filename,
          originalName: up.originalName,
          descripcion: fileDesc,
          expiracion: expiration,
          sizeBytes: up.sizeBytes,
        }),
      });
      setSelectedFile(null);
      setFileDesc('');
      notify('Almacén', 'Archivo subido y vinculado.');
    } catch (err) {
      notify('Error', (err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const deleteFile = async (folderId: string, filename: string) => {
    try {
      await apiRequest(
        `/api/files/folders/${folderId}/files/${encodeURIComponent(filename)}`,
        { method: 'DELETE' }
      );
    } catch (err) {
      notify('Error', (err as Error).message);
    }
  };

  const filteredFiles = (activeFolder?.archivos || [])
    .slice()
    .reverse()
    .filter((f) => {
      if (!search.trim()) return true;
      const haystack = `${f.originalName} ${f.descripcion || ''} ${f.fecha} ${f.subido_por}`.toLowerCase();
      return haystack.includes(search.toLowerCase());
    });

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* FOLDERS SIDEBAR */}
      <aside className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-4">
        <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
          <FolderPlus className="h-4 w-4 text-amber-600" />
          <span>Carpetas</span>
        </h2>

        {isAdmin && (
          <form
            onSubmit={saveFolder}
            className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950"
          >
            <input
              type="text"
              required
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
              placeholder="Nombre de carpeta"
              className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900"
            />
            <textarea
              rows={2}
              value={folderDesc}
              onChange={(e) => setFolderDesc(e.target.value)}
              placeholder="Descripción..."
              className="w-full rounded-xl border border-slate-200 bg-white p-2.5 text-sm dark:border-slate-700 dark:bg-slate-900"
            />
            <button
              type="submit"
              className="min-h-[42px] w-full rounded-xl bg-amber-600 text-xs font-semibold text-white hover:bg-amber-700"
            >
              {editFolderId ? 'Guardar Cambios' : 'Crear Carpeta'}
            </button>
          </form>
        )}

        <div className="space-y-1.5">
          {folders.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">Sin carpetas creadas.</p>
          ) : (
            folders.map((f) => {
              const active = f.id === activeFolderId;
              return (
                <div
                  key={f.id}
                  onClick={() => setActiveFolderId(f.id)}
                  className={`flex cursor-pointer items-center justify-between rounded-xl border p-3 transition-colors ${
                    active
                      ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/30'
                      : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                      <Folder className="h-4 w-4 shrink-0 text-amber-600" />
                      <span className="truncate">{f.nombre}</span>
                    </div>
                    <p className="truncate text-xs text-slate-500">
                      {f.descripcion || `${f.archivos?.length || 0} archivos`}
                    </p>
                  </div>
                  {isAdmin && (
                    <div className="flex shrink-0 gap-1" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => {
                          setEditFolderId(f.id);
                          setFolderName(f.nombre);
                          setFolderDesc(f.descripcion);
                        }}
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-amber-600 hover:bg-amber-100 dark:hover:bg-amber-900/40"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteFolder(f.id)}
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-red-600 hover:bg-red-100 dark:hover:bg-red-900/40"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* FILES LIST & UPLOAD */}
      <section className="space-y-4 lg:col-span-8">
        {activeFolder ? (
          <>
            <form
              onSubmit={uploadToFolder}
              className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
            >
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {activeFolder.nombre}
                </h3>
                {activeFolder.descripcion && (
                  <p className="text-xs text-slate-500">{activeFolder.descripcion}</p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <div className="sm:col-span-5">
                  <input
                    type="file"
                    required
                    onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950"
                  />
                </div>
                <div className="sm:col-span-4">
                  <input
                    type="text"
                    value={fileDesc}
                    onChange={(e) => setFileDesc(e.target.value)}
                    placeholder="Descripción (opcional)"
                    className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-800 dark:bg-slate-950"
                  />
                </div>
                <div className="sm:col-span-3">
                  <select
                    value={expiration}
                    onChange={(e) => setExpiration(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-800 dark:bg-slate-950"
                  >
                    <option value="perm">Permanente</option>
                    <option value="12h">Expira en 12h</option>
                    <option value="1d">Expira en 1 día</option>
                    <option value="1w">Expira en 1 semana</option>
                    <option value="1m">Expira en 1 mes</option>
                  </select>
                </div>
              </div>

              <button
                type="submit"
                disabled={uploading || !selectedFile}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-600 px-5 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                <Upload className="h-4 w-4" />
                <span>{uploading ? 'Subiendo...' : 'Subir Archivo'}</span>
              </button>
            </form>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="relative mb-4">
                <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar documento por nombre, descripción o usuario..."
                  className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm dark:border-slate-800 dark:bg-slate-950"
                />
              </div>

              {filteredFiles.length === 0 ? (
                <p className="py-10 text-center text-xs text-slate-500">
                  No hay archivos en esta carpeta.
                </p>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {filteredFiles.map((f) => (
                    <div
                      key={f.filename}
                      className="flex flex-col justify-between gap-3 py-3 sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0 flex-1">
                        <a
                          href={buildUploadUrl(companyId, f.filename)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-2 text-sm font-semibold text-blue-600 hover:underline dark:text-blue-400"
                        >
                          <FileText className="h-4 w-4 shrink-0" />
                          <span className="truncate">{f.originalName || f.filename}</span>
                        </a>
                        {f.descripcion && (
                          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                            {f.descripcion}
                          </p>
                        )}
                        <p className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                          {f.subido_por} · {f.fecha} ·{' '}
                          {f.fecha_expiracion ? `Expira: ${f.fecha_expiracion}` : 'Permanente'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <a
                          href={buildUploadUrl(companyId, f.filename)}
                          download={f.originalName || f.filename}
                          className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                          <Download className="h-4 w-4" />
                        </a>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => deleteFile(activeFolder.id, f.filename)}
                            className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 text-red-600 hover:bg-red-50 dark:border-slate-700 dark:hover:bg-red-950/30"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="flex h-64 items-center justify-center rounded-2xl border border-slate-200 bg-white text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
            Selecciona o crea una carpeta para gestionar archivos.
          </div>
        )}
      </section>
    </div>
  );
};
