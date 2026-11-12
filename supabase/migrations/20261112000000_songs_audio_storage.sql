-- Migration: Add persistent original audio columns to songs table
-- Required additions to songs table only:
-- original_audio_object_key (text), original_filename (text), duration_seconds (numeric)

ALTER TABLE public.songs
  ADD COLUMN IF NOT EXISTS original_audio_object_key text,
  ADD COLUMN IF NOT EXISTS original_filename text,
  ADD COLUMN IF NOT EXISTS duration_seconds numeric;

-- Helpful index for fast queries by user and job
CREATE INDEX IF NOT EXISTS idx_songs_user_id ON public.songs(user_id);
CREATE INDEX IF NOT EXISTS idx_songs_job_id ON public.songs(job_id);

COMMENT ON COLUMN public.songs.original_audio_object_key IS 'Cloudflare R2 storage key for the original recording (users/{user_id}/songs/{song_id}/original.{ext}).';
COMMENT ON COLUMN public.songs.original_filename IS 'Original filename of the uploaded audio or video file.';
COMMENT ON COLUMN public.songs.duration_seconds IS 'Duration of the audio recording in seconds.';
