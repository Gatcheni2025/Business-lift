# Teyza Admin voucher email and shop location update

## Restore signup GPS and enable township selection

Run this block in the existing VPS shell. The installer verifies its inputs, backs up the previous assets and restarts the staff gateway to serve the new files. It also verifies the public registration and Admin responses after the restart.

```bash
sudo bash <<'BASH'
set -euo pipefail
umask 077
work=$(mktemp -d /root/teyza-location-XXXXXX)
script="$work/install-signup-location-reuse.py"
curl -fsS --max-time 60 https://raw.githubusercontent.com/Gatcheni2025/Business-lift/142b6b0a3bc2624a41677fb56474af2881585309/tools/vps-deployment/install-signup-location-reuse.py -o "$script"
test "$(git hash-object "$script")" = 9b1cda290bcac2a4c29b703fc19440ac684a9571
/usr/bin/python3 -I "$script" install
BASH
```

Reload Admin and open **Business Acquisition**. Select a province, choose a town, then choose the matching locality and search. NBC staff can browse towns within their assigned province. The free-text field supports additional places outside the shortcut list.

## Connect the verified Zoho Campaigns sender

Use the existing Teyza organization. Its Campaigns administrator sets up the voucher message once. The Teyza Admin workspace then handles the review and submission of each individual email.

1. Choose a private Campaigns mailing list and the marketing topic for the Teyza voucher offer. Use a list without signup emails, automatic email-on-add or other sending triggers. A staff member's explicit workflow trigger starts the voucher email.
2. In Campaigns, create the contact fields **Teyza Voucher Subject** and **Teyza Voucher Message**. The message field must support multiline text and the full 5,000-character Admin message. Use the Campaigns merge-field picker in the email subject and content. Preview the rendered message against the exact subject and body with an internal test contact, including line breaks. Keep the Campaigns unsubscribe footer.
3. Connect that email to a custom-trigger workflow in the verified Teyza organization. Select the verified sender and the correct reply mailbox. Activate only that single voucher email in the workflow. Save the workflow key, trigger key, list key, topic ID and account region.
4. Provision a Campaigns OAuth client for the VPS with the scopes `ZohoCampaigns.contact.UPDATE` and `ZohoCampaigns.workflow.CREATE`. Place the connection in `/etc/teyza/teyza-campaigns.json`, owned by root with mode 0600. Set the JSON properties `region`, `clientId`, `clientSecret`, `refreshToken`, `workflowKey`, `triggerKey`, `listKey`, `topicId` and `templateVersion`. The accepted template version is `voucher-introduction-v1`. Use the data centre for the existing Campaigns organization. Store credentials on the VPS.
5. After the connection file and Campaigns workflow are ready, run the following block in the VPS shell. The installer verifies the pinned adapter and SQL, adds the restricted CRM functions and configures systemd to load the credential for the staff gateway. The installer sends zero messages.

```bash
sudo bash <<'BASH'
set -euo pipefail
umask 077
work=$(mktemp -d /root/teyza-campaigns-XXXXXX)
script="$work/install-voucher-campaigns.py"
curl -fsS --max-time 60 https://raw.githubusercontent.com/Gatcheni2025/Business-lift/99f785fcc681f849fcd55dab7917555d1fe1d8c5/tools/vps-deployment/install-voucher-campaigns.py -o "$script"
test "$(git hash-object "$script")" = b7cc57d6b5d557cf824be19ebb37db5b4010f63c
/usr/bin/python3 -I "$script"
BASH
```

## Use the composer

Open **Business Acquisition → View contact → Send email**. Check the prefilled business email, subject, town, voucher benefits and consultant name. The voucher covers 12 months of listing after approval. The introduction directs the business to download Teyza first and follow the business registration link. Confirm that the issued voucher is included with the invitation before sending; the business does not need to reply YES to receive it.

Record the business’s email permission. Select **Review & send**, check the message, confirm the permission reference, and click **Send voucher email via Zoho Campaigns**. Teyza rechecks the directory address, staff assignment and opt-out state. Each business and recipient address can have one initial submission. An uncertain provider response remains reserved for review in Zoho.

For first live acceptance, use a consenting internal business and compare the delivered subject, body, sender, links and reply address against the Admin preview. Campaigns workflow acceptance records a reference in Admin. Delivery and bounces are checked in Campaigns.

## Confirm shopper features

An owner with an approved address-only listing opens **My business → Set my shop map pin** while at the premises. After the owner consents and submits device GPS, Admin reviews the location. Refresh the shopper map within the selected radius after approval.

The owner can enable a verified WhatsApp number under **My business → Customer chat → Manage public chat and calls**. Admin can also open **Advertising Studio → Public business profile · photo, chat and call** to publish an owner-authorized storefront image. Refresh the shopper card, tap Chat and verify that WhatsApp opens the business conversation.

The live VPS shopper card-checkout flag is separate from merchant listing, selling and advertising subscriptions. An active Paystack subscription alone does not enable shopper card settlement.
