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
        self.assertEqual(c.MIGRATION_PREVIOUS_CONTROLLER,"5e3d14aa78a11da7656c8a447fab355219886e0e")
        self.assertEqual(c.MIGRATION_FIRST_CONTROLLER,"6eddf4e051e6a357a0da47771b64caf91b981750")


    def test_transient_health_only_recovers_on_success(self):
        with patch.object(c,"run",side_effect=[b"private failure\n429",b"private failure\n503",b'{"ready":true}\n200']) as run, patch.object(c.time,"sleep") as sleep:
            self.assertEqual(c.health_response(["curl"],"fixed health"),(200,b'{"ready":true}'))
            self.assertEqual(run.call_count,3)
            self.assertEqual(sleep.call_count,2)
    def test_persistent_health_error_retains_failure_status(self):
        with patch.object(c,"run",return_value=b"unavailable\n503") as run, patch.object(c.time,"sleep"):
            with self.assertRaisesRegex(RuntimeError,"Private health HTTP 503"):
                c.socket_health("/run/teyza-public-review/review.sock")
            self.assertEqual(run.call_count,4)
    def test_unexpected_health_status_not_retried(self):
        with patch.object(c,"run",return_value=b"denied\n401") as run, patch.object(c.time,"sleep"):
            with self.assertRaisesRegex(RuntimeError,"Private health HTTP 401"):
                c.socket_health("/run/teyza-public-review/review.sock")
            self.assertEqual(run.call_count,1)
    def test_intake_status_and_body_use_one_get(self):
        with patch.object(c,"run",return_value=b'{"schema":1}\n200') as run:
            self.assertEqual(c.intake_readiness(),("200",b'{"schema":1}'))
            self.assertEqual(run.call_count,1)
            self.assertIn("GET",run.call_args.args[0])
    def test_readiness_checks_payment_lock_and_actual_health(self):
        valid={"schema":1,"publicContactEnabled":True,"publicRegistrationEnabled":False,"phoneProvider":"twilio","noticeVersion":"public-contact-v1"}
        import json
        with patch.object(c,"run",side_effect=[b"config",b"inactive"]), patch.object(c,"curl",side_effect=[b"503",b"503",b"401"]) as curl, patch.object(c,"intake_readiness",return_value=("200",json.dumps(valid).encode())) as intake, patch.object(c,"socket_health",side_effect=[{"evidenceRuntimeReady":True,"paymentsEnabled":True},{"reviewReady":True},{"paymentReady":True}]):
            self.assertEqual(c.readiness(),c.hashlib.sha256(b"config").hexdigest())
            self.assertEqual(intake.call_count,1)
            self.assertEqual(curl.call_count,3)
    def test_payment_lock_failure_still_blocks(self):
        with patch.object(c,"run",return_value=b"config"), patch.object(c,"curl",return_value=b"200") as curl, patch.object(c,"intake_readiness",return_value=("200",b"{}")), patch.object(c,"socket_health",side_effect=[{"evidenceRuntimeReady":True,"paymentsEnabled":True},{"reviewReady":True},{"paymentReady":True}]):
            with self.assertRaisesRegex(RuntimeError,"Payment lock"):
                c.readiness()
            self.assertEqual(curl.call_count,1)


if __name__=="__main__":
    unittest.main()
