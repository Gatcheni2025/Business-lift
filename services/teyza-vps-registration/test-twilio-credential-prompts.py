import importlib.util
from pathlib import Path
import unittest
spec=importlib.util.spec_from_file_location('installer',Path(__file__).with_name('deploy-twilio-pilot.py'))
installer=importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)
class CredentialPromptTests(unittest.TestCase):
    def test_retry_only_invalid_field_without_echo(self):
        ac='AC'+'a'*32
        va='VA'+'b'*32
        sk='SK'+'c'*32
        secret='d'*32
        bad='invalid-secret-like-value!'
        inputs=iter([va,ac,' ',va,ac,sk,bad,secret])
        prompts=[];messages=[]
        def read(prompt):
            prompts.append(prompt)
            return next(inputs)
        result=installer.prompt_credentials(read,messages.append)
        self.assertEqual(list(result.values()),[ac,va,sk,secret])
        self.assertEqual(len(prompts),8)
        self.assertEqual(prompts[0],prompts[1])
        self.assertEqual(prompts[2],prompts[3])
        self.assertEqual(prompts[4],prompts[5])
        self.assertEqual(prompts[6],prompts[7])
        output=' '.join(messages)
        for value in (ac,va,sk,secret,bad):
            self.assertNotIn(value,output)
        self.assertEqual(sum('format accepted.' in m for m in messages),4)
    def test_cancellation_propagates(self):
        def read(prompt):raise KeyboardInterrupt()
        with self.assertRaises(KeyboardInterrupt):
            installer.prompt_credentials(read,lambda _:None)
if __name__=='__main__':unittest.main()
