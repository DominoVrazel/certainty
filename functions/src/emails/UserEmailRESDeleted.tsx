import React from "react";

import {
  Html,
  Head,
  Body,
  Container,
  Heading,
  Text,
  Img,
} from "@react-email/components";

interface ReservationDeletedNotificationProps {
  userFirstName: string;
  /**
   * Which training was cancelled. A club with several bookings could not tell
   * from this mail which one it had lost — it said only that one of them was
   * gone. All optional, because the same mail is rendered for older payloads
   * that carried nothing but the name.
   */
  courseName?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  lineNumber?: number;
  /**
   * Set when the club cancelled its own booking.
   *
   * This mail was written for the resort calling a training off, and said
   * "ZRUŠENÁ strediskom" whoever had done it — so the first club to cancel
   * its own booking was told the resort had taken its training away, and
   * sent to ask the resort why.
   */
  cancelledByClub?: boolean;
}

export function ReservationDeletedNotification({
  userFirstName,
  courseName,
  date,
  startTime,
  endTime,
  lineNumber,
  cancelledByClub,
}: ReservationDeletedNotificationProps) {
  return (
    <Html>
      <Head>
        <style>
          {`
          .ResDeletedText{
            color: #a01616;
            font-size: 20px;
            font-weight: bold;
          }
          
          .heading{
            font-size: 28px;
          }

          p{
            font-size: 18px;
          }

          .body{
            display: flex;
            font-family: Helvetica, sans-serif;
          }

          .container{
            width: 80%;
            background-color: #fafafa;
            padding-left: 2vw;
            padding-right: 2vw;
            padding-top: 2vw;
            padding-bottom: 2vw;
            border-radius: 1vw;
            margin-top: 4vw;
            margin-bottom: 1vw;
          }
        
        `}
        </style>
      </Head>
      <Body className="body">
        <Container className="container">
          <Img
            src="cid:zsl-logo"
            alt="Ski Team Slovakia"
            width="100"
            style={{ paddingLeft: "1vw" }}
          />
          <Heading className="heading">Dobrý deň {userFirstName},</Heading>
          <Text>
            <p>
              {cancelledByClub ? (
                <>
                  Vaša rezervácia bola{" "}
                  <span className="ResDeletedText">ZRUŠENÁ</span> na vašu
                  žiadosť.
                </>
              ) : (
                <>
                  Vaša rezervácia bola{" "}
                  <span className="ResDeletedText">ZRUŠENÁ</span> strediskom.
                </>
              )}
            </p>

            {date && (
              <p>
                Zrušený bol tréning {courseName ? <>na zjazdovke <b>{courseName}</b> </> : null}
                na deň <b>{date}</b>
                {startTime ? (
                  <>
                    {" "}od <b>{startTime}</b> do <b>{endTime}</b>
                  </>
                ) : null}
                {lineNumber ? (
                  <>
                    {" "}v trati <b>{lineNumber}</b>
                  </>
                ) : null}
                .
              </p>
            )}

            {cancelledByClub ? (
              <p>
                Termín je opäť voľný. Ak ste ho zrušili omylom, môžete ho
                rezervovať znova v kalendári strediska.
              </p>
            ) : (
              <p>
                Pre viac informácii napíšte na e-mail strediska. Nájdete ho na
                stránke kliknutím na tlačidlo "Návod ako postupovať" v
                kalendári daného strediska.
              </p>
            )}
          </Text>

          <Img
            src="cid:zsl-logo"
            alt="ZSL Logo"
            width="100"
            style={{ paddingBottom: "10px" }}
          />
        </Container>
      </Body>
    </Html>
  );
}

export default ReservationDeletedNotification;
