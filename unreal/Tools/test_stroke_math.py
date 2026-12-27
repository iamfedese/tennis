import math
import unittest

import stroke_math as sm

DT = 1 / 120


def swing(contact, side, height, length=1.6):
    """Strings go back slowly, whip through the ball, then wrap round the body more gently."""
    out = []
    for i in range(int(length / DT)):
        u = i * DT - contact
        a = 1.9 * math.tanh(u * 9)  # angle round the body, quickest at contact
        out.append((side * math.cos(a) * 0.95, height + 0.25 * math.tanh(u * 5), 0.45 + math.sin(a) * 0.8))
    return out


class Contact(unittest.TestCase):
    def test_groundstrokes(self):
        for motion, side in (("Forehand", 1), ("Backhand", -1)):
            i = sm.find_contact(swing(0.8, side, 1.0), DT, motion)
            self.assertAlmostEqual(i * DT, 0.8, delta=0.03)

    def test_serve_is_met_at_the_top(self):
        track = []
        for i in range(300):
            u = i * DT - 1.4
            # a fast racket drop behind the back at -0.25 s must not be mistaken for contact
            drop = -1.3 * math.exp(-((u + 0.25) / 0.09) ** 2)
            track.append((0.2, 2.65 + drop - 3.0 * max(0.0, u) ** 2 * 4, -0.3 + 0.8 * (1 + math.tanh(u * 8))))
        i = sm.find_contact(track, DT, "Serve")
        self.assertAlmostEqual(i * DT, 1.4, delta=0.05)

    def test_names(self):
        self.assertEqual(sm.classify("Anim_Tennis_ForehandTopspin_01"), ("Forehand", 5))
        self.assertEqual(sm.classify("Fore-Hand Volley"), ("Forehand", 16))
        self.assertEqual(sm.classify("BackHand_Slice"), ("Backhand", 10))
        self.assertEqual(sm.classify("Serve_Flat"), ("Serve", 64))
        self.assertIsNone(sm.classify("Tennis_Idle"))
        self.assertIsNone(sm.classify("Serve_Receive_Ready"))

    def test_too_short(self):
        self.assertIsNone(sm.find_contact([(0, 1, 0)] * 3, DT, "Forehand"))


if __name__ == "__main__":
    unittest.main()
