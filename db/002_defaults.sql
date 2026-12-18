-- Editable starting configuration, not application constants.
INSERT INTO verification_requirements(title,description,allowed_mimes,max_bytes,sort_order)
VALUES ('Proof of identity','Clear, valid government-issued identification.',ARRAY['application/pdf','image/jpeg','image/png'],5242880,10),
 ('Proof of address','A recent document showing your residential address.',ARRAY['application/pdf','image/jpeg','image/png'],5242880,20);
INSERT INTO rejection_reasons(label) VALUES ('Document is expired'),('Image or text is unreadable'),('Information does not match profile'),('Incorrect document type'),('Incomplete document');
