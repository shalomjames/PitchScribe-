-- Migration: Add sheet_music_pdf_url column to public.songs table
ALTER TABLE public.songs
  ADD COLUMN IF NOT EXISTS sheet_music_pdf_url text;

COMMENT ON COLUMN public.songs.sheet_music_pdf_url IS 'Optional URL to Mirelo-generated sheet music PDF for this song.';
