import { useState } from 'react';
import { Download, FileText, Plus, Trash2 } from 'lucide-react';
import { auth } from '../firebase';
import { ATTACHMENT_ACCEPT, canUploadJobAttachment } from '../lib/attachments';
import { downloadStorageFile, formatFileSize } from '../lib/media';

export default function JobAttachments({ job, profile, files, uploadingFiles, deleteAttachment, handleAttachmentUpload }) {
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(null);
  const canUpload = Boolean(handleAttachmentUpload) && canUploadJobAttachment(job, profile, auth.currentUser?.email);
  const download = async (file) => {
    setError('');
    setDownloading(file.id);
    try {
      // Legacy documents keep their recorded Storage paths. Never render stored URLs as links.
      await downloadStorageFile(file.path || file.url, file.name);
    } catch (err) {
      console.error('Document download failed', err.code || err.message);
      setError('Unable to download this file. Please contact SVSH if the problem continues.');
    } finally {
      setDownloading(null);
    }
  };
  return (
    <div className="rounded-2xl bg-slate-900 p-3 border border-slate-700">
      <div className="text-slate-300 text-sm mb-2 flex items-center gap-2">
        <FileText size={15} /> Files &amp; documents {files.length > 0 && `(${files.length})`}
        {uploadingFiles && <span className="text-teal-300 text-xs" role="status">Uploading...</span>}
      </div>
      {files.length ? (
        <ul className="space-y-2">
          {files.map((file) => (
            <li key={file.id} className="flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-sm">
              <div className="flex-1 min-w-0">
                <button type="button" title={file.name} disabled={downloading != null} onClick={() => download(file)} className="text-left block max-w-full truncate text-teal-300 hover:underline disabled:opacity-60">{file.name}</button>
                <p className="text-slate-400 text-xs break-all">{file.uploadedBy || 'SVSH'} {file.uploaderRole === 'client' && '· Client'}</p>
              </div>
              <span className="text-slate-400 text-xs shrink-0">{formatFileSize(file.size)}</span>
              <button type="button" aria-label={`Download ${file.name}`} onClick={() => download(file)} disabled={downloading != null} className="text-teal-300 disabled:opacity-60"><Download size={15} /></button>
              {deleteAttachment && (profile.role === 'admin' || (!file.uploaderUid && ['tech', 'seniorConsultant'].includes(profile.role) && !job.invoiceSent)) && (
                <button type="button" aria-label={`Delete ${file.name}`} onClick={() => deleteAttachment(job, file)} className="text-red-300 hover:text-red-200"><Trash2 size={14} /></button>
              )}
            </li>
          ))}
        </ul>
      ) : <div className="rounded-2xl border border-dashed border-slate-700 p-4 text-center text-slate-500 text-sm">No files yet</div>}
      {error && <p className="mt-2 text-sm text-red-300" role="alert">{error}</p>}
      {canUpload && (
        <div className="mt-3">
          <label htmlFor={`attach-${job.id}`} className="cursor-pointer inline-flex items-center gap-2 rounded-2xl border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-200 hover:bg-slate-700 transition">
            <Plus size={15} /> Add files
          </label>
          <input id={`attach-${job.id}`} type="file" multiple disabled={uploadingFiles} className="sr-only" accept={ATTACHMENT_ACCEPT} onChange={(e) => handleAttachmentUpload(e, job)} />
          <p className="text-xs text-slate-400 mt-2">PDF, Office documents, TXT, CSV, JPG, PNG or WebP · Under 25 MB per file.</p>
          <p className="text-xs text-slate-400">Shared with authorized job participants. Do not include passwords or access secrets.</p>
        </div>
      )}
    </div>
  );
}
