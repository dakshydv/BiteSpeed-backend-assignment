import express from "express";
import { PrismaClient } from "@prisma/client";
import dotenv from "dotenv";

const app = express();
app.use(express.json());

dotenv.config();

const prisma = new PrismaClient();

const PORT = process.env.PORT;

app.post("/identify", async (req, res) => {
  const { email, phoneNumber } = req.body;

  if (!email && !phoneNumber) {
    return res.status(400).json({ error: "Email or phoneNumber required" });
  }

  try {
    // contacts with either email or phone number
    const initialMatches = await prisma.contact.findMany({
      where: {
        OR: [
          email ? { email } : {},
          phoneNumber ? { phoneNumber } : {},
        ],
      },
    });

    // If no matches → create new primary
    if (initialMatches.length === 0) {
      const newContact = await prisma.contact.create({
        data: {
          email,
          phoneNumber,
          linkPrecedence: "primary",
        },
      });

      return res.json({
        contact: {
          primaryContactId: newContact.id,
          emails: [email].filter(Boolean),
          phoneNumbers: [phoneNumber].filter(Boolean),
          secondaryContactIds: [],
        },
      });
    }

    // Collect all connected contacts 
    let allContacts = [...initialMatches];
    let toExplore = [...initialMatches.map((c) => c.id)];
    const visited = new Set(toExplore);

    while (toExplore.length > 0) {
      const currentId = toExplore.pop();

      const linked = await prisma.contact.findMany({
        where: {
          OR: [{ linkedId: currentId }, { id: currentId }],
        },
      });

      for (const c of linked) {
        if (!visited.has(c.id)) {
          visited.add(c.id);
          toExplore.push(c.id);
          allContacts.push(c);
        }
      }
    }

    // Find all primaries among these
    const primaries = allContacts.filter(
      (c) => c.linkPrecedence === "primary"
    );

    // Determine the oldest primary 
    const oldestPrimary = primaries.sort(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime()
    )[0];

    // Merge all other primaries into the oldest
    for (const p of primaries) {
      if (p.id !== oldestPrimary.id) {
        await prisma.contact.update({
          where: { id: p.id },
          data: {
            linkPrecedence: "secondary",
            linkedId: oldestPrimary.id,
          },
        });
      }
    }

    const existingEmails = new Set(allContacts.map((c) => c.email).filter(Boolean));
    const existingPhones = new Set(allContacts.map((c) => c.phoneNumber).filter(Boolean));

    if (
      (email && !existingEmails.has(email)) ||
      (phoneNumber && !existingPhones.has(phoneNumber))
    ) {
      await prisma.contact.create({
        data: {
          email,
          phoneNumber,
          linkPrecedence: "secondary",
          linkedId: oldestPrimary.id,
        },
      });
    }

    const finalContacts = await prisma.contact.findMany({
      where: {
        OR: [
          { id: oldestPrimary.id },
          { linkedId: oldestPrimary.id },
        ],
      },
    });

    const emails = [
      ...new Set(finalContacts.map((c) => c.email).filter(Boolean)),
    ];
    const phoneNumbers = [
      ...new Set(finalContacts.map((c) => c.phoneNumber).filter(Boolean)),
    ];
    const secondaryIds = finalContacts
      .filter((c) => c.linkPrecedence === "secondary")
      .map((c) => c.id);

    res.json({
      contact: {
        primaryContactId: oldestPrimary.id,
        emails,
        phoneNumbers,
        secondaryContactIds: secondaryIds,
      },
    });
  } catch (error) {
    res.status(500).json({ error: "Internal server error" });
  }
});

app.listen(PORT, () => {
  console.log(`server running on port ${PORT}`);
});