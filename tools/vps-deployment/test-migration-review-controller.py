#!/usr/bin/env python3
"""Disposable checks: no VPS, credentials, database writes or network."""
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec=importlib.util.spec_from_file_location("controller",Path(__file__).with_name("teyza-github-migration-review-control.py"))
c=importlib.util.module_from_spec(spec)
spec.loader.exec_module(c)

class MigrationControllerTests(unittest.TestCase):
    def test_every_deployment_contract_is_permitted(self):
        signatures=c.HISTORY_NAMES+(c.ELIGIBLE,c.MIGRATION_QUEUE,c.SIG)
        with patch.object(c,"psql",return_value='{"owner":10}') as query:
            result=c.migration_contracts()
            self.assertEqual(tuple(result),signatures)
            self.assertEqual(query.call_count,len(signatures))
            for sig,call in zip(signatures,query.call_args_list):
                self.assertIn("to_regprocedure('teyza_registration."+sig+"')",call.args[0])
    def test_unknown_signature_rejected_before_sql(self):
        with patch.object(c,"psql") as query:
            with self.assertRaisesRegex(RuntimeError,"Unexpected database function"):
                c.catalog_contract("unapproved_function()")
            query.assert_not_called()
    def test_missing_contract_stops_before_deploy(self):
        with patch.object(c,"psql",return_value=""):
            with self.assertRaisesRegex(RuntimeError,"Missing database function contract"):
                c.migration_contracts()
    def test_windows_archive_normalization(self):
        original=Path(spec.origin).read_bytes()
        self.assertEqual(c.migration_controller_bytes(original.replace(b"\n",b"\r\n")),original)
        self.assertTrue(original.startswith(b"#!/usr/bin/python3 -I\n"))
        with self.assertRaisesRegex(RuntimeError,"Unexpected controller interpreter"):
            c.migration_controller_bytes(b"#!/bin/sh\n")
    def test_previous_controller_is_known(self):
        self.assertEqual(c.MIGRATION_PREVIOUS_CONTROLLER,"6eddf4e051e6a357a0da47771b64caf91b981750")

if __name__=="__main__":
    unittest.main()
