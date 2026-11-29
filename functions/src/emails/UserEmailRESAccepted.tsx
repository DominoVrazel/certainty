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

interface ReservationAcceptedNotificationProps {
  userFirstName: string;
}

export function ReservationAcceptedNotification({
  userFirstName,
}: ReservationAcceptedNotificationProps) {
  return (
    <Html>
      <Head>
        <style>
          {`
          .ResAcceptedText{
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
              Vaša rezervácia bola{" "}
              <span className="ResAcceptedText">POTVRDENÁ</span> strediskom.
              Tešíme sa na Vašu návštevu a prajeme úspešný tréning.
            </p>

            <p> S pozdravom,</p>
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

export default ReservationAcceptedNotification;
