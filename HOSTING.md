# Hosting NiVi

Run the NiVi Node server as one always-on HTTPS web service using the Dockerfile. Mount a persistent volume at the directory named by NIVI_STATE_DIR. The runtime must be able to write to that directory. It holds order records, invoice reconciliation, catalogue snapshots, and uploads. Set the host health check to /api/nivi/healthz. That check reports whether NiVi is answering, independently of provider availability.

Set SITE_ORIGIN to the final HTTPS site origin and use the hosting platform's PORT. Set HOST=0.0.0.0. Add the site's exact origin to the Google OAuth Web Client's authorized JavaScript origins. Keep the Google OAuth web client and approved staff list in the service settings.

Configure provider credentials through the hosting service's secret settings. Use the local .env.example as a reference and retain a stable SESSION_SECRET for each environment. Use the Nivi Test Zoho organisation and Razorpay Test Mode for acceptance testing. Set NIVI_TEST_CHECKOUT=true and NIVI_ZOHO_DRAFT_INVOICES=true and supply the test customer and order/invoice field IDs. Set NIVI_RAZORPAY_ONLY_TEST=false for the invoice test workflow. Configure Razorpay Test Mode's payment.captured webhook on /api/nivi/webhooks/razorpay/test with a dedicated signing secret. Verify a single capture creates one numbered draft in Nivi Test.

Run the hosted test preview alongside the current A4 storefront. Decide the live invoicing and payment setup before promoting a hosted preview to the customer-facing domain.

## Render Free and Supabase Free

1. Run integration/supabase-state.sql in the SQL Editor of a dedicated NiVi test project with the Data API enabled.
2. Create a Render Free Web Service from a private source repository using the Docker runtime. Set the health check path to /api/nivi/healthz. Render supplies the HTTPS origin and the Docker image binds to the service port.
3. Set NIVI_SUPABASE_URL to the project origin and NIVI_SUPABASE_SERVICE_KEY to its server secret key in Render's environment settings. NiVi uses the private database table for checkout, receipts, customer profiles, delivery tracking, editorial content and galleries. Keep the table inaccessible to public and signed-in browser roles. Leave both settings absent for local filesystem storage.
4. Add only the dedicated Zoho Test organization credentials and Razorpay test settings for this deployment. Register the Render origin in Google Cloud and configure the Razorpay Test webhook. Test a new order and check that its invoice is still available after a server restart.

This setup starts with empty hosted state. Render Free can sleep after inactivity, and Supabase can pause inactive free projects. The hosted test environment uses one app instance.
