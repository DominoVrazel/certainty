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

interface ReservationNotificationProps {
  userFirstName: string;
  course: string;
  date: string;
  startTime: string;
  endTime: string;
  lineNumber: number;
  baseUrl: string;
  promoCodesString: string;
  /**
   * Whether the resort confirms bookings by itself. When it does, nothing is
   * expected of the club and the mail must not tell it to wait — which is
   * what this said to everybody before the setting existed.
   */
  autoConfirmed?: boolean;
}

export function ReservationNotification({
  userFirstName,
  course,
  date,
  startTime,
  endTime,
  lineNumber,
  promoCodesString,
  autoConfirmed,
}: ReservationNotificationProps) {
  return (
    <Html>
      <Head>
        <style>
          {`
          .ResCreatedText{
            color: #008000;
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
            border-radius: 1vw;
            margin-top: 4vw;
            margin-bottom: 1vw;
          }

          .feedback-link{
            margin-left: 10px;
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
              <b>
                Vaša rezervácia bola úspešne{" "}
                <span className="ResCreatedText">VYTVORENÁ</span> .
              </b>
            </p>
            <p>
              {" "}
              Rezervácia pre zjazdovku <b>{course}</b> na deň <b>{date}</b> od{" "}
              <b>{startTime}</b> do <b>{endTime}</b> v trati <b>{lineNumber}</b>{" "}
              bola vytvorená.
            </p>

            {autoConfirmed ? (
              /*
                Nothing about confirmation here. Where the resort confirms
                automatically, "confirmed" is not news to the club — the
                booking exists, which the line above already says. Telling
                somebody there is nothing for them to do is itself something
                to read.
              */
              <p>
                Detaily nájdete na rezervačnej stránke v <b>DETAILE</b> Vašej
                rezervácie.
              </p>
            ) : (
              <p>
                <b>Rezerváciu ešte potvrdí stredisko.</b> Z Vašej strany nie je
                potrebné nič robiť — o potvrdení Vám príde e-mail.
              </p>
            )}

            {/* Both halves under one condition. The codes were conditional
                and the line telling you where to redeem them was not, so a
                club that ordered no tickets got a mail with no codes in it
                and a link for spending them. */}
            {promoCodesString && (
              <>
                <p>
                  <b>Promo kódy:</b>
                  <br />
                  {promoCodesString}
                </p>
                <p>
                  <b>Kódy môžete uplatniť na:</b>
                  <a
                    href="https://bachledka.skiperformance.com/sk/All-Year/store#/sk/All-Year/buy?is_promo=1&is_promo_offer=0&promo_connector_id=200"
                    className="feedback-link"
                  >
                    Link na stránku.
                  </a>
                </p>
              </>
            )}

            <p> S pozdravom,</p>
          </Text>
          <Img
            src="cid:zsl-logo"
            alt="ZSL Logo"
            width="100"
            style={{ paddingBottom: "30px" }}
          />
        </Container>
      </Body>
    </Html>
  );
}

export default ReservationNotification;
