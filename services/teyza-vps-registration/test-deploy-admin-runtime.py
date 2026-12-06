import importlib.util
from pathlib import Path
import os
import shutil
import subprocess
import sys
import unittest
from unittest.mock import patch

spec=importlib.util.spec_from_file_location('deploy_admin_verification',
    Path(__file__).with_name('deploy-admin-verification.py'))
module=importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class StaffRuntimeTest(unittest.TestCase):
    def test_resolves_running_node_outside_path(self):
        node=shutil.which('node')
        self.assertIsNotNone(node)
        child=subprocess.Popen([node,'-e','setInterval(()=>{},1000)'])
        try:
            real_get=module.get
            def read(args):
                if args[0]=='systemctl':return str(child.pid)
                return real_get(args)
            with patch.object(module,'get',side_effect=read),patch.dict(os.environ,{'PATH':'/nonexistent'}):
                actual=module.service_node()
                self.assertEqual(Path(actual),Path(os.readlink('/proc/'+str(child.pid)+'/exe')))
                subprocess.run([actual,'--check',str(Path(__file__).with_name('admin-verification.cjs'))],check=True)
        finally:
            child.terminate()
            child.wait(timeout=5)

    def test_rejects_non_node_process(self):
        with patch.object(module,'get',return_value=str(os.getpid())):
            with self.assertRaisesRegex(RuntimeError,'not an accessible Node'):
                module.service_node()

    def test_rejects_stopped_service(self):
        with patch.object(module,'get',return_value='0'):
            with self.assertRaisesRegex(RuntimeError,'no running main process'):
                module.service_node()

if __name__=='__main__':unittest.main()
