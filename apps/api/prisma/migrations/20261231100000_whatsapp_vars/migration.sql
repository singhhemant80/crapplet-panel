-- keep the template variables so a failed WhatsApp message can be sent again unchanged
ALTER TABLE "WhatsappMessage" ADD COLUMN "vars" JSONB;
