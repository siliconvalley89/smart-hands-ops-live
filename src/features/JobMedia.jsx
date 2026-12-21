import { Camera } from 'lucide-react';
import JobAttachments from './JobAttachments';
import useJobPhotos from '../hooks/useJobPhotos';
import JobPhotos from './JobPhotos';

export default function JobMedia({
  job,
  profile,
  now,
  uploadingPhotos,
  uploadingFiles,
  canDownloadPhotos,
  downloadPhotos,
  deletePhoto,
  handlePhotoUpload,
  deleteAttachment,
  handleAttachmentUpload,
}) {
  const { photos, files } = useJobPhotos(job);

  return (
    <>
      <div className="flex items-center gap-2 text-sm text-slate-400 uppercase tracking-[0.18em] mb-4">
        <Camera size={16} /> Job photos
        {uploadingPhotos && <span className="text-teal-300 normal-case tracking-normal">Uploading photo...</span>}
      </div>
      <div className="grid gap-3">
        <JobPhotos job={job} profile={profile} now={now} photos={photos} canDownloadPhotos={canDownloadPhotos} downloadPhotos={downloadPhotos} deletePhoto={deletePhoto} handlePhotoUpload={handlePhotoUpload} />
        <JobAttachments job={job} profile={profile} files={files} uploadingFiles={uploadingFiles} deleteAttachment={deleteAttachment} handleAttachmentUpload={handleAttachmentUpload} />
      </div>
    </>
  );
}
