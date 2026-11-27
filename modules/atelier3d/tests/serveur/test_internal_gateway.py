"""Les requêtes de l’atelier intégré exigent une preuve interne à usage unique."""
import unittest

from atelier.internal_gateway import InternalGateway


class InternalGatewayTests(unittest.TestCase):
    def test_accepts_once_and_refuses_missing_forged_or_replayed_proof(self):
        gateway = InternalGateway("a" * 64, clock=lambda: 1000)
        proof = InternalGateway.sign("a" * 64, "GET", "/imprimante-api/health", 1000, "b" * 32)
        self.assertTrue(gateway.verify("GET", "/imprimante-api/health", proof))
        self.assertFalse(gateway.verify("GET", "/imprimante-api/health", proof))
        self.assertFalse(gateway.verify("POST", "/imprimante-api/health", proof))
        self.assertFalse(gateway.verify("GET", "/imprimante-api/health", ""))

    def test_rejects_expired_and_invalid_proofs(self):
        gateway = InternalGateway("a" * 64, clock=lambda: 1000)
        expired = InternalGateway.sign("a" * 64, "GET", "/health", 900, "c" * 32)
        malformed = "1000." + "d" * 32 + ".not-a-signature"
        self.assertFalse(gateway.verify("GET", "/health", expired))
        self.assertFalse(gateway.verify("GET", "/health", malformed))

    def test_proof_is_bound_to_the_private_portal_session(self):
        gateway = InternalGateway("a" * 64, clock=lambda: 1000)
        session = "1" * 64
        other_session = "2" * 64
        proof = InternalGateway.sign("a" * 64, "POST", "/imprimante-api/reauth", 1000, "e" * 32, session)
        self.assertTrue(gateway.verify("POST", "/imprimante-api/reauth", proof, session))
        self.assertFalse(gateway.verify("POST", "/imprimante-api/reauth", proof, other_session))
        self.assertFalse(gateway.verify("POST", "/imprimante-api/reauth", proof, "not-a-digest"))


if __name__ == "__main__":
    unittest.main()
