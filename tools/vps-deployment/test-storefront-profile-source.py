from pathlib import Path
import runpy, subprocess
root=Path('tools/vps-deployment')
pictures=runpy.run_path(str(root/'install-profile-pictures.py'))
profile=runpy.run_path(str(root/'storefront-profile-patches.py'))
base=Path('services/teyza-vps-registration/benefits/server.cjs').read_text()
patched=profile['patch_local'](pictures['service'](base))
assert "action==='businessCover'" in patched and "action==='businessAbout'" in patched
assert "edit_cover_v1" in patched and "edit_about_v1" in patched
assert "edit_picture_v1" in patched
subprocess.run(['node','--check','-'],input=patched,text=True,check=True)
for p in ['public-evidence-gateway.cjs','public-evidence-gateway-owner-documents.cjs']:
    subprocess.run(['node','--check','services/teyza-vps-registration/'+p],check=True)
for p in ['registration-public-evidence.mjs','registration-real-evidence.mjs']:
    subprocess.run(['node','--check','web/app-first/public/js/'+p],check=True)
subprocess.run(['python3','-m','py_compile',str(root/'repair-current-listing-chat.py')],check=True)
print('Storefront Local and registration source syntax checks passed')
